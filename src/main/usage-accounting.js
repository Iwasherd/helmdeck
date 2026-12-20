import { randomUUID } from 'node:crypto';

const MAX_PROMPT_PREVIEW_CHARS = 280;
const MAX_TOOL_PREVIEW_CHARS = 220;
const SENSITIVE_TOOL_KEY = /token|password|secret|authorization|cookie|credential|api.?key/i;

function tokens(value) {
  const parsed = Number(value || 0);
  return Number.isFinite(parsed) ? Math.max(0, Math.trunc(parsed)) : 0;
}

function hasUsageField(usage, ...keys) {
  return keys.some((key) => Object.prototype.hasOwnProperty.call(usage, key));
}

export function normalizeUsage(usage = {}, { engine = '' } = {}) {
  const reportedInput = tokens(usage.input_tokens ?? usage.inputTokens);
  const codexCachedInput = tokens(usage.cached_input_tokens ?? usage.cachedInputTokens);
  const codexShape = engine === 'codex' || hasUsageField(usage, 'cached_input_tokens', 'cachedInputTokens');
  const cacheMetricsAvailable = codexShape
    ? hasUsageField(usage, 'cached_input_tokens', 'cachedInputTokens')
    : hasUsageField(
      usage,
      'cache_read_input_tokens', 'cacheReadInputTokens',
      'cache_creation_input_tokens', 'cacheCreationInputTokens',
    );
  return {
    // Codex includes cached input inside input_tokens. Store only the fresh portion in
    // inputTokens and the cached subset separately so totals remain unchanged.
    inputTokens: codexShape ? Math.max(0, reportedInput - codexCachedInput) : reportedInput,
    outputTokens: tokens(usage.output_tokens ?? usage.outputTokens),
    cacheReadTokens: codexShape
      ? codexCachedInput
      : tokens(usage.cache_read_input_tokens ?? usage.cacheReadInputTokens),
    cacheCreationTokens: codexShape
      ? 0
      : tokens(usage.cache_creation_input_tokens ?? usage.cacheCreationInputTokens),
    cacheMetricsAvailable,
  };
}

function usageTotal(usage) {
  return usage.inputTokens + usage.outputTokens + usage.cacheReadTokens + usage.cacheCreationTokens;
}

function contentChars(content) {
  if (typeof content === 'string') return content.length;
  try { return JSON.stringify(content ?? '').length; }
  catch { return String(content ?? '').length; }
}

function promptText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map((block) => {
    if (typeof block === 'string') return block;
    if (block?.type === 'text' || block?.type === 'input_text') return block.text || '';
    return '';
  }).filter(Boolean).join('\n');
}

function promptPreview(content) {
  const full = promptText(content).replace(/\s+/g, ' ').trim();
  if (!full) return { preview: '', chars: 0 };
  return {
    preview: full.length > MAX_PROMPT_PREVIEW_CHARS ? `${full.slice(0, MAX_PROMPT_PREVIEW_CHARS - 1)}…` : full,
    chars: full.length,
  };
}

function compactText(value, max = MAX_TOOL_PREVIEW_CHARS) {
  const text = String(value ?? '')
    .replace(/\b(authorization)\s*:\s*(?:bearer\s+)?[^\s"'`;]+/gi, '$1: [redacted]')
    .replace(/\b(bearer\s+)[a-z0-9._~+/=-]+/gi, '$1[redacted]')
    .replace(/(--?(?:token|password|secret|api[-_]?key|authorization|cookie|credential)\s+)[^\s;]+/gi, '$1[redacted]')
    .replace(/\b(token|password|secret|api[-_]?key|cookie|credential)\s*([=:])\s*[^\s;]+/gi, '$1$2[redacted]')
    .replace(/\s+/g, ' ').trim();
  if (!text) return '';
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

export function toolInputPreview(name, input) {
  const tool = String(name || 'Tool');
  if (!input || typeof input !== 'object') return compactText(input);
  const value = (key) => SENSITIVE_TOOL_KEY.test(key) ? '' : compactText(input[key]);
  if (/^(Bash|Shell|exec_command)$/i.test(tool)) return value('command') || value('cmd');
  if (/^(Read|Write|Edit|MultiEdit|NotebookRead|NotebookEdit)$/i.test(tool)) {
    const file = value('file_path') || value('path') || value('notebook_path');
    const offset = Number(input.offset || 0);
    const limit = Number(input.limit || 0);
    const range = offset || limit ? ` · lines ${offset || 1}${limit ? `–${(offset || 1) + limit - 1}` : '+'}` : '';
    return compactText(`${file || 'file'}${range}`);
  }
  if (/^(Grep|Glob|ToolSearch)$/i.test(tool)) {
    const query = value('pattern') || value('query') || value('path');
    const path = value('path');
    return compactText(path && path !== query ? `${query} · ${path}` : query);
  }
  if (/^(Agent|Task)$/i.test(tool)) {
    return value('description') || value('prompt') || value('task');
  }
  const fields = [];
  for (const [key, raw] of Object.entries(input)) {
    if (SENSITIVE_TOOL_KEY.test(key) || raw == null || typeof raw === 'object') continue;
    const shown = compactText(raw, 90);
    if (shown) fields.push(`${key}: ${shown}`);
    if (fields.length >= 3) break;
  }
  return compactText(fields.join(' · '));
}

function toolBlocks(event) {
  const blocks = event?.message?.content;
  return Array.isArray(blocks) ? blocks.filter((block) => block?.type === 'tool_use') : [];
}

export class UsageTracker {
  constructor({ store, now = () => Date.now(), onUpdate = () => {}, projectInfo = () => ({}) }) {
    this.store = store;
    this.now = now;
    this.onUpdate = onUpdate;
    this.projectInfo = projectInfo;
    this.sessions = new Map();
  }

  state(projectId) {
    if (!this.sessions.has(projectId)) {
      this.sessions.set(projectId, {
        sessionId: '', model: '', turn: null, lastCodexUsage: '', lastCompleted: null,
        pendingPrompt: '', pendingPromptChars: 0,
      });
    }
    return this.sessions.get(projectId);
  }

  notePrompt(projectId, content) {
    const prompt = promptPreview(content);
    if (!prompt.preview) return;
    const state = this.state(projectId);
    if (!state.turn) {
      state.pendingPrompt = prompt.preview;
      state.pendingPromptChars = prompt.chars;
      return;
    }
    if (state.turn.promptPreview === prompt.preview || state.turn.promptPreview?.endsWith(` / ${prompt.preview}`)) return;
    state.turn.promptPreview = state.turn.promptPreview
      ? `${state.turn.promptPreview} / ${prompt.preview}`.slice(0, MAX_PROMPT_PREVIEW_CHARS)
      : prompt.preview;
    state.turn.promptChars = tokens(state.turn.promptChars) + prompt.chars;
    this.store.updateTurnPrompt(state.turn.id, state.turn.promptPreview, state.turn.promptChars);
    this.emit(projectId);
  }

  ensureTurn(projectId, engine, event) {
    const state = this.state(projectId);
    if (state.turn) return state.turn;
    const info = this.projectInfo(projectId) || {};
    const turn = {
      id: randomUUID(), projectId, engine: engine || info.engine || 'claude',
      sessionId: event?.session_id || state.sessionId || '',
      model: event?.message?.model || state.model || info.model || '',
      startedAt: this.now(), inputTokens: 0, outputTokens: 0,
      cacheReadTokens: 0, cacheCreationTokens: 0, apiCalls: 0, toolCalls: 0,
      promptPreview: state.pendingPrompt || '', promptChars: state.pendingPromptChars || 0,
    };
    state.pendingPrompt = '';
    state.pendingPromptChars = 0;
    state.turn = turn;
    state.lastCodexUsage = '';
    this.store.beginTurn(turn);
    return turn;
  }

  emit(projectId, completed = false) {
    const state = this.state(projectId);
    const turn = completed ? state.lastCompleted : state.turn;
    if (!turn) return;
    this.onUpdate(projectId, { ...turn, completed });
  }

  handle(projectId, engine, event) {
    if (!projectId || !event) return;
    const state = this.state(projectId);
    if (event.session_id) state.sessionId = event.session_id;
    if (event.type === 'system' && event.subtype === 'init') {
      state.sessionId = event.session_id || state.sessionId;
      state.model = event.model || state.model;
      return;
    }
    if (event.type === 'deck:remote-user') {
      this.notePrompt(projectId, event.text || '');
      return;
    }
    if (event.type === 'user') {
      const content = event.message?.content;
      const hasToolResult = Array.isArray(content)
        && content.some((block) => block?.type === 'tool_result');
      if (!hasToolResult) {
        this.notePrompt(projectId, content);
        return;
      }
    }

    if (event.type === 'assistant') {
      const blocks = toolBlocks(event);
      const rawUsage = event.message?.usage;
      if (!rawUsage && !blocks.length) return;
      const turn = this.ensureTurn(projectId, engine, event);
      if (event.message?.model) { state.model = event.message.model; turn.model = event.message.model; }
      for (const block of blocks) {
        this.store.addTool(turn.id, {
          id: block.id, name: block.name || 'tool', startedAt: this.now(),
          inputChars: contentChars(block.input), requestId: event.request_id || event.uuid || '',
          inputPreview: toolInputPreview(block.name, block.input),
        });
        state.lastCodexUsage = '';
      }
      if (rawUsage) {
        const usage = normalizeUsage(rawUsage, { engine });
        const signature = `${usage.inputTokens}:${usage.outputTokens}:${usage.cacheReadTokens}:${usage.cacheCreationTokens}:${usage.cacheMetricsAvailable ? 1 : 0}`;
        if (!(engine === 'codex' && signature === state.lastCodexUsage)) {
          const totals = this.store.addStep(turn.id, {
            ...usage, createdAt: this.now(), model: event.message?.model || turn.model,
            requestId: event.request_id || event.uuid || '', isSubagent: !!event.parent_tool_use_id,
            contextWindow: event.message?.modelContextWindow
              || event.message?.model_context_window || rawUsage.model_context_window || 0,
          });
          turn.inputTokens = totals.input_tokens;
          turn.outputTokens = totals.output_tokens;
          turn.cacheReadTokens = totals.cache_read_tokens;
          turn.cacheCreationTokens = totals.cache_creation_tokens;
          turn.apiCalls = totals.api_calls;
          turn.toolCalls = totals.tool_calls;
          if (engine === 'codex') state.lastCodexUsage = signature;
        }
      }
      this.emit(projectId);
      return;
    }

    if (event.type === 'user' && state.turn && Array.isArray(event.message?.content)) {
      for (const block of event.message.content) {
        if (block?.type !== 'tool_result') continue;
        this.store.completeTool(state.turn.id, {
          id: block.tool_use_id, endedAt: this.now(), resultChars: contentChars(block.content),
          isError: !!block.is_error,
        });
      }
      return;
    }

    if (event.type === 'result' && state.turn) {
      const turn = state.turn;
      const completed = {
        ...turn, endedAt: this.now(), status: event.subtype || (event.is_error ? 'error' : 'success'),
        costUsd: event.total_cost_usd ?? null, durationMs: event.duration_ms ?? null,
        numTurns: event.num_turns ?? null,
      };
      const stored = this.store.finishTurn(turn.id, {
        endedAt: completed.endedAt, status: completed.status, cumulativeCostUsd: completed.costUsd,
        durationMs: completed.durationMs, numTurns: completed.numTurns, modelUsage: event.modelUsage,
      });
      completed.costUsd = stored?.cost_usd ?? null;
      completed.cumulativeCostUsd = stored?.cumulative_cost_usd ?? event.total_cost_usd ?? null;
      state.turn = null;
      state.lastCodexUsage = '';
      state.lastCompleted = completed;
      this.emit(projectId, true);
      return;
    }

    if ((event.type === 'deck:error' || event.type === 'deck:closed') && state.turn) {
      const turn = state.turn;
      const completed = { ...turn, endedAt: this.now(), status: event.type === 'deck:error' ? 'error' : 'closed' };
      this.store.finishTurn(turn.id, { endedAt: completed.endedAt, status: completed.status });
      state.turn = null;
      state.lastCompleted = completed;
      this.emit(projectId, true);
    }
  }

  snapshot(projectId) {
    const state = this.state(projectId);
    const turn = state.turn || state.lastCompleted;
    return turn ? { ...turn, completed: !state.turn, totalTokens: usageTotal(turn) } : null;
  }
}
