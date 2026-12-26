import { query } from '@anthropic-ai/claude-agent-sdk';
import { randomUUID } from 'node:crypto';
import { resolve, sep } from 'node:path';
import { setLastSession } from './store.js';
import { withDeckQuestionnairePrompt } from './questionnaire.js';
import { claudeExecutableOption } from './claude-executable.js';
import { agentScopeOption } from './agent-scope.js';
import { readOnlyMcpToolAllowed, taskMetadataCommandAllowed, taskMetadataPathAllowed, ticketStatusCommandAllowed, ticketStatusMcpToolAllowed } from '../shared/task-metadata.js';
import { semanticReviewCommandAllowed } from '../shared/semantic-review.js';

// Build deny rules from the list of excluded paths so the model can NOT
// read/search/list/edit them, i.e. the folders also disappear from the LLM context.
const DENY_TOOLS = ['Read', 'Edit', 'Write', 'Glob', 'Grep', 'LS'];
export const CLAUDE_AUTO_COMPACT_TOKENS = 400_000;
export const DEFAULT_CLAUDE_EFFORT = 'high';
const CLAUDE_EFFORTS = new Set(['low', 'medium', 'high', 'xhigh']);

export const TOKEN_EFFICIENCY_PROMPT = [
  'Token-efficiency rules (preserve correctness and verification):',
  '- Batch independent read-only investigations in the same model step when possible.',
  '- Prefer targeted rg searches and bounded file/log reads; do not reread unchanged content.',
  '- Use subagents only when they save main-context tokens or run independent work in parallel.',
  '- Ask subagents for concise, evidence-backed summaries instead of full transcripts.',
  '- Keep tool output bounded, but never skip tests or necessary evidence merely to save tokens.',
].join('\n');

// Subagents launched without an explicit model run on this cheaper default instead of the main model.
export const DEFAULT_CLAUDE_SUBAGENT_MODEL = 'sonnet';

// Always use the Claude Code CLI OAuth login (subscription), never a paid API key from the environment.
export function claudeSessionEnv(env = process.env) {
  return {
    ...env,
    ANTHROPIC_API_KEY: undefined,
    CLAUDE_CODE_SUBAGENT_MODEL: env.CLAUDE_CODE_SUBAGENT_MODEL || DEFAULT_CLAUDE_SUBAGENT_MODEL,
  };
}

export function normalizeClaudeEffort(value) {
  const effort = String(value || '').trim().toLowerCase();
  return CLAUDE_EFFORTS.has(effort) ? effort : DEFAULT_CLAUDE_EFFORT;
}

// readDir: a folder outside the project that the agent may read without a question.
export function buildClaudeRuntimeConfig(project = {}, systemPrompt = '', readDir = '') {
  const effort = normalizeClaudeEffort(project.claudeEffort);
  const deny = buildDenyRules(project.excludes || []);
  const append = withDeckQuestionnairePrompt(
    [systemPrompt, TOKEN_EFFICIENCY_PROMPT].filter((item) => String(item || '').trim()).join('\n\n'),
  );
  return {
    effort,
    settings: {
      autoCompactEnabled: true,
      autoCompactWindow: CLAUDE_AUTO_COMPACT_TOKENS,
      effortLevel: effort,
      ...(deny.length || readDir ? {
        permissions: { ...(deny.length ? { deny } : {}), ...(readDir ? { allow: [`Read(/${readDir}/**)`] } : {}) },
      } : {}),
    },
    systemPrompt: { type: 'preset', preset: 'claude_code', append },
  };
}

// PreToolUse hooks run before permission modes, allow rules and canUseTool, so a deny here holds
// even in bypassPermissions / acceptEdits / Helmdeck "allow all" and for subagent tool calls.
export function secureGatewayHooks(gateway) {
  return gateway?.preToolUse ? { hooks: { PreToolUse: [{ hooks: [gateway.preToolUse] }] } } : {};
}

export function buildDenyRules(excludes = []) {
  const rules = [];
  for (const rel of excludes) {
    if (!rel) continue;
    for (const t of DENY_TOOLS) {
      rules.push(`${t}(${rel})`);
      rules.push(`${t}(${rel}/**)`);
    }
  }
  return rules;
}

function inside(root, path) {
  const base = resolve(root);
  const target = resolve(base, path || '.');
  return target === base || target.startsWith(base + sep);
}

export function conflictToolPermission(cwd, conflictFiles, toolName, toolInput = {}) {
  const readable = new Set(['Read', 'Glob', 'Grep', 'LS']);
  if (readable.has(toolName)) {
    const path = toolInput.file_path || toolInput.path || cwd;
    return inside(cwd, path)
      ? { behavior: 'allow', updatedInput: toolInput }
      : { behavior: 'deny', message: 'Conflict resolver may only inspect files inside the checkout.' };
  }
  if (toolName === 'Edit' || toolName === 'Write') {
    const target = resolve(cwd, toolInput.file_path || '');
    const allowed = new Set(conflictFiles.map((file) => resolve(cwd, file)));
    return allowed.has(target)
      ? { behavior: 'allow', updatedInput: toolInput }
      : { behavior: 'deny', message: 'Conflict resolver may only edit the reported conflict files.' };
  }
  return { behavior: 'deny', message: 'This tool is outside the automatic conflict-resolution task.' };
}

export function taskMetadataToolPermission(cwd, toolName, toolInput = {}) {
  const readable = new Set(['Read', 'Glob', 'Grep', 'LS']);
  if (readable.has(toolName)) {
    const path = toolInput.file_path || toolInput.path || cwd;
    return inside(cwd, path) && taskMetadataPathAllowed(path)
      ? { behavior: 'allow', updatedInput: toolInput }
      : { behavior: 'deny', message: 'Task discovery may only inspect non-secret files inside the checkout.' };
  }
  if (toolName === 'Bash') {
    return taskMetadataCommandAllowed(toolInput.command)
      ? { behavior: 'allow', updatedInput: toolInput }
      : { behavior: 'deny', message: 'Task discovery only permits read-only repository and tracker commands.' };
  }
  if (toolName === 'WebFetch' || toolName === 'WebSearch') {
    return { behavior: 'allow', updatedInput: toolInput };
  }
  // Trackers reached through MCP (Jira via Atlassian, Linear, GitHub) and the project
  // knowledge base: allow their read-only operations so discovery can list assigned tickets.
  if (readOnlyMcpToolAllowed(toolName)) {
    return { behavior: 'allow', updatedInput: toolInput };
  }
  return { behavior: 'deny', message: 'Task discovery is read-only.' };
}

// Permission for the "start ticket" agent: everything task discovery may read, PLUS a single
// status transition of the ticket. No other tracker or repository mutation is allowed.
export function ticketStartToolPermission(cwd, toolName, toolInput = {}) {
  const base = taskMetadataToolPermission(cwd, toolName, toolInput);
  if (base.behavior === 'allow') return base;
  if (ticketStatusMcpToolAllowed(toolName)) return { behavior: 'allow', updatedInput: toolInput };
  if (toolName === 'Bash' && ticketStatusCommandAllowed(toolInput.command)) return { behavior: 'allow', updatedInput: toolInput };
  return { behavior: 'deny', message: 'Starting a ticket may only read the tracker and transition the ticket status.' };
}

export function semanticReviewToolPermission(cwd, toolName, toolInput = {}) {
  const readable = new Set(['Read', 'Glob', 'Grep', 'LS']);
  if (readable.has(toolName)) {
    const path = toolInput.file_path || toolInput.path || cwd;
    return inside(cwd, path) && taskMetadataPathAllowed(path)
      ? { behavior: 'allow', updatedInput: toolInput }
      : { behavior: 'deny', message: 'Semantic review may only inspect non-secret files inside the checkout.' };
  }
  if (toolName === 'Bash') {
    return semanticReviewCommandAllowed(toolInput.command)
      ? { behavior: 'allow', updatedInput: toolInput }
      : { behavior: 'deny', message: 'Semantic review only permits read-only repository inspection.' };
  }
  return { behavior: 'deny', message: 'Semantic review is read-only.' };
}

/**
 * Manages Claude Agent SDK sessions: one interactive session per project.
 * Session events are forwarded to the renderer via emit(projectId, event).
 */
export class SessionManager {
  constructor({ emit, requestPermission, makeBrowserMcp, makeKbMcp, makeForgeMcp, makeDebugMcp, makeSecureGateway }) {
    this.emit = emit;
    this.requestPermission = requestPermission; // (req) => Promise<PermissionResult>
    this.makeBrowserMcp = makeBrowserMcp; // factory: a fresh MCP browser for EVERY session
    this.makeKbMcp = makeKbMcp; // factory: knowledge base MCP per session (per project)
    this.makeForgeMcp = makeForgeMcp; // factory: git hosting MCP (review threads) per session
    this.makeDebugMcp = makeDebugMcp; // factory: MCP debugger tools per session
    // Factory: secure data gateway for the project, or null when the project is not gateway-enabled.
    this.makeSecureGateway = makeSecureGateway;
    this.sessions = new Map(); // projectId -> { q, push, end }
    this.oneShots = new Set(); // abort controllers for headless conflict resolvers
  }

  has(projectId) {
    return this.sessions.has(projectId);
  }

  secureGatewayFor(project) {
    if (!this.makeSecureGateway) return null;
    try {
      return this.makeSecureGateway(project) || null;
    } catch (err) {
      console.warn('[secure] gateway setup failed:', err?.message || err);
      return null;
    }
  }

  async runOneShot(project, {
    cwd = project.dir,
    prompt,
    model = '',
    conflictFiles = [],
    canUseTool,
    maxTurns = 30,
    timeoutMs = 10 * 60_000,
  } = {}) {
    const abortController = new AbortController();
    this.oneShots.add(abortController);
    const timer = setTimeout(() => abortController.abort(new Error('One-shot agent timed out')), timeoutMs);
    timer.unref?.();
    let result = null;
    try {
      const gateway = this.secureGatewayFor(project);
      const stream = query({
        prompt,
        options: {
          cwd,
          ...claudeExecutableOption(),
          ...agentScopeOption(),
          abortController,
          includePartialMessages: false,
          env: claudeSessionEnv(),
          maxTurns,
          ...(model && model !== 'auto' ? { model } : {}),
          canUseTool: canUseTool
            || ((toolName, toolInput) => conflictToolPermission(cwd, conflictFiles, toolName, toolInput)),
          ...secureGatewayHooks(gateway),
        },
      });
      for await (const message of stream) {
        if (message.type === 'result') result = message;
      }
      if (!result || (result.subtype && result.subtype !== 'success')) {
        throw new Error(result?.result || result?.subtype || 'Claude one-shot agent did not complete');
      }
      return result;
    } finally {
      clearTimeout(timer);
      this.oneShots.delete(abortController);
    }
  }

  start(project, { resume = false, systemPrompt = '', model = '', readDir = '' } = {}) {
    if (this.sessions.has(project.id)) return;

    // Queue of incoming user messages as an async generator
    const queue = [];
    let notify = null;
    let ended = false;

    const push = (msg) => {
      queue.push(msg);
      if (notify) {
        notify();
        notify = null;
      }
    };
    const end = () => {
      ended = true;
      if (notify) {
        notify();
        notify = null;
      }
    };

    async function* input() {
      while (true) {
        while (queue.length === 0 && !ended) {
          await new Promise((resolve) => (notify = resolve));
        }
        if (ended && queue.length === 0) return;
        yield queue.shift();
      }
    }

    const manager = this;
    // One gateway per session: its pseudonym map must stay stable for the whole conversation.
    const gateway = this.secureGatewayFor(project);
    const runtime = buildClaudeRuntimeConfig(project, [systemPrompt, gateway?.prompt].filter(Boolean).join('\n\n'), readDir);
    // CLI stderr carries OAuth links for remote MCP servers. Forward them to the renderer
    // so the Authenticate button opens the sign-in page.
    const onStderr = (data) => {
      const text = String(data || '');
      if (/https?:\/\/|oauth|authoriz|authenticat|\btoken\b|mcp/i.test(text)) {
        manager.emit(project.id, { type: 'deck:stderr', text });
      }
    };
    const q = query({
      prompt: input(),
      options: {
        cwd: project.dir,
        ...claudeExecutableOption(),
        // Own systemd scope with a memory cap: a runaway agent command cannot take Helmdeck down.
        ...agentScopeOption({ onStderr }),
        includePartialMessages: true,
        env: claudeSessionEnv(),
        // Compact a long tool loop before each following request has to reread hundreds
        // of thousands of cached tokens. This does not cap turns or subagents.
        effort: runtime.effort,
        settings: runtime.settings,
        // the selected "agent" + Helmdeck safeguards on top of the Claude Code preset
        systemPrompt: runtime.systemPrompt,
        // MCP servers: built-in browser + knowledge base (own instances per session)
        mcpServers: {
          ...(this.makeBrowserMcp ? { browser: this.makeBrowserMcp() } : {}),
          ...(this.makeKbMcp ? { knowledge: this.makeKbMcp(project) } : {}),
          ...(this.makeForgeMcp ? { forge: this.makeForgeMcp(project) } : {}),
          ...(this.makeDebugMcp ? { debugger: this.makeDebugMcp(project) } : {}),
          ...(gateway ? { secure: gateway.createMcp() } : {}),
        },
        ...secureGatewayHooks(gateway),
        ...(resume && project.lastSessionId ? { resume: project.lastSessionId } : {}),
        // selected model (alias 'sonnet'/'opus'/'haiku'/'opusplan' or a full id);
        // empty / 'auto' -> the SDK uses its default; in 'auto' mode the router sets the model on the fly
        ...(model && model !== 'auto' ? { model } : {}),
        stderr: onStderr,
        canUseTool: async (toolName, toolInput, { signal, suggestions, decisionReason }) => {
          if (toolName === 'AskUserQuestion' || toolName === 'ExitPlanMode') {
            console.log(`[deck] canUseTool ${toolName}:`, JSON.stringify(toolInput));
          }
          const requestId = randomUUID();
          return manager.requestPermission({
            requestId,
            projectId: project.id,
            toolName,
            input: toolInput,
            suggestions,
            decisionReason,
            signal,
          });
        },
      },
    });

    const rec = { q, push, end, stopped: false, effort: runtime.effort };
    this.sessions.set(project.id, rec);

    // Read the message stream and forward it to the renderer
    (async () => {
      try {
        for await (const message of q) {
          if (message.type === 'system' && message.subtype === 'init') {
            setLastSession(project.id, message.session_id);
          }
          manager.emit(project.id, message);
        }
        if (!rec.stopped) manager.emit(project.id, { type: 'deck:closed' });
      } catch (err) {
        if (!rec.stopped) manager.emit(project.id, { type: 'deck:error', error: String(err?.message || err) });
      } finally {
        if (manager.sessions.get(project.id) === rec) manager.sessions.delete(project.id);
      }
    })();
  }

  send(projectId, content) {
    const session = this.sessions.get(projectId);
    if (!session) throw new Error('Session is not running');
    // content: a string (plain message) or an array of blocks (text + images)
    session.push({
      type: 'user',
      message: { role: 'user', content },
      parent_tool_use_id: null,
    });
  }

  steer(projectId, content) {
    return this.send(projectId, content);
  }

  async interrupt(projectId) {
    const session = this.sessions.get(projectId);
    if (session) await session.q.interrupt();
  }

  stop(projectId) {
    const session = this.sessions.get(projectId);
    if (session) {
      session.stopped = true;
      session.end();
      // delete immediately so a restart does not trip over a stream that is not closed yet
      this.sessions.delete(projectId);
    }
  }

  stopAll() {
    for (const [, session] of this.sessions) {
      session.stopped = true;
      session.end();
    }
    for (const controller of this.oneShots) controller.abort(new Error('Helmdeck is shutting down'));
    this.oneShots.clear();
  }

  // Stop a specific background task of the session
  async stopTask(projectId, taskId) {
    const session = this.sessions.get(projectId);
    if (session?.q?.stopTask) await session.q.stopTask(taskId);
  }

  // Apply updated excludes to a live session (deny rules on the fly)
  async applyExcludes(projectId, excludes) {
    const session = this.sessions.get(projectId);
    if (session?.q?.applyFlagSettings) {
      await session.q.applyFlagSettings({ permissions: { deny: buildDenyRules(excludes) } });
    }
  }

  // --- MCP servers ---
  async mcpStatus(projectId) {
    const session = this.sessions.get(projectId);
    if (!session?.q?.mcpServerStatus) return [];
    try { return await session.q.mcpServerStatus(); } catch { return []; }
  }

  // Switch the model of a live session on the fly (for per-request auto-routing)
  async setModel(projectId, model) {
    const session = this.sessions.get(projectId);
    if (!session?.q?.setModel) return false;
    // An SDK refusal (unsupported CLI version, unavailable model, auth) must
    // reach the picker. Otherwise it can persist/display a model never applied.
    await session.q.setModel(model || undefined);
    return this.sessions.get(projectId) === session;
  }

  async setEffort(projectId, effort) {
    const session = this.sessions.get(projectId);
    if (!session?.q?.applyFlagSettings) return false;
    const normalized = normalizeClaudeEffort(effort);
    try {
      await session.q.applyFlagSettings({ effortLevel: normalized });
      session.effort = normalized;
      return true;
    } catch {
      return false;
    }
  }

  async mcpReconnect(projectId, name) {
    const session = this.sessions.get(projectId);
    if (session?.q?.reconnectMcpServer) await session.q.reconnectMcpServer(name);
  }

  async mcpToggle(projectId, name, enabled) {
    const session = this.sessions.get(projectId);
    if (session?.q?.toggleMcpServer) await session.q.toggleMcpServer(name, enabled);
  }
}
