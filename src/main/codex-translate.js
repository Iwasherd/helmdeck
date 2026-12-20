// Translate codex app-server (v2) JSON-RPC traffic into the Claude-Agent-SDK-shaped
// `session:event` objects that the renderer's reduceSessionEvent already understands.
// This is the "speak Claude" adapter: the renderer stays engine-agnostic, all Codex
// specifics are normalized here. Pure functions only (no IO) so they are unit-testable.
import { toolResultText as normalizeToolResultText } from '../shared/tool-result-text.js';
//
// Claude-shaped events produced (consumed by lib/session-reducer.js):
//   { type:'system', subtype:'init', session_id, cwd, model, modelContextWindow, tools, slash_commands }
//   { type:'stream_event', event:{ type:'content_block_delta', delta:{ type:'text_delta', text } } }
//   { type:'assistant', message:{ content:[ text | tool_use ], model, usage? } }
//   { type:'user', message:{ content:[ { type:'tool_result', tool_use_id, content, is_error } ] } }
//   { type:'result', subtype:'success' }
//   { type:'deck:error', error } | { type:'deck:closed' }

// Codex ThreadItem.type → a deck tool-card name (must read like a Claude tool name so the
// existing card summarizer + activity-category map render it nicely).
const TOOL_NAMES = {
  commandExecution: 'Bash',
  fileChange: 'Edit',
  webSearch: 'WebSearch',
};
const TOOL_ITEMS = new Set(['commandExecution', 'fileChange', 'mcpToolCall', 'webSearch']);

function toolName(item) {
  if (item.type === 'mcpToolCall') return `${item.server || 'mcp'}/${item.tool || 'tool'}`;
  return TOOL_NAMES[item.type] || item.type;
}

// Build a tool_use `input` so the existing tool card / preview renders sensibly.
function toolInput(item) {
  switch (item.type) {
    case 'commandExecution':
      return { command: item.command || '', cwd: item.cwd || '' };
    case 'fileChange':
      return {
        file_path: (item.changes && item.changes[0] && item.changes[0].path) || '',
        changes: (item.changes || []).map((c) => ({ path: c.path, kind: c.kind })),
      };
    case 'mcpToolCall':
      return item.arguments && typeof item.arguments === 'object'
        ? item.arguments
        : { arguments: item.arguments };
    case 'webSearch':
      return { query: item.query || '' };
    default:
      return {};
  }
}

function itemToolResultText(item) {
  switch (item.type) {
    case 'commandExecution':
      return item.aggregatedOutput || '';
    case 'fileChange':
      return (item.changes || []).map((c) => c.diff || c.path).join('\n');
    case 'mcpToolCall':
      if (item.error) return typeof item.error === 'string' ? item.error : JSON.stringify(item.error);
      return normalizeToolResultText(item.result);
    case 'webSearch':
      return item.query || '';
    default:
      return '';
  }
}

function toolIsError(item) {
  // Codex statuses: "inProgress" | "completed" | "failed" | "declined".
  if (item.type === 'commandExecution') return item.exitCode != null && item.exitCode !== 0;
  if (item.type === 'fileChange') return !!item.status && item.status !== 'completed';
  if (item.type === 'mcpToolCall') return !!item.error;
  return false;
}

function errText(e) {
  if (!e) return '';
  if (typeof e === 'string') return e;
  return e.message || JSON.stringify(e);
}

// Synthesize the `system/init` event. Emitted by the manager right after thread/start
// (when model + context window are known), independent of notification ordering.
export function buildCodexInit({ threadId = '', cwd = '', model = '', contextWindow = 0, tools = [] } = {}) {
  return {
    type: 'system',
    subtype: 'init',
    session_id: threadId,
    cwd,
    model,
    ...(contextWindow ? { modelContextWindow: contextWindow } : {}),
    tools,
    slash_commands: ['status'],
    skills: [],
  };
}

function startItem(item, ctx) {
  if (item.type === 'agentMessage' && item.phase) {
    return [{ type: 'deck:agent-message', itemId: item.id, phase: item.phase }];
  }
  if (TOOL_ITEMS.has(item.type)) {
    return [{
      type: 'assistant',
      message: { model: ctx.model || '', content: [{ type: 'tool_use', id: item.id, name: toolName(item), input: toolInput(item) }] },
    }];
  }
  // userMessage echo / reasoning / agentMessage-start: nothing to render at start.
  return [];
}

function completeItem(item, ctx) {
  if (item.type === 'agentMessage') {
    const text = item.text || '';
    return [{ type: 'assistant', message: { model: ctx.model || '', ...(item.phase ? { phase: item.phase, itemId: item.id } : {}), content: text ? [{ type: 'text', text }] : [] } }];
  }
  if (TOOL_ITEMS.has(item.type)) {
    return [{
      type: 'user',
      message: { content: [{ type: 'tool_result', tool_use_id: item.id, is_error: toolIsError(item), content: itemToolResultText(item) }] },
    }];
  }
  return [];
}

// Carry token usage as an empty-content assistant event → reducer sets ctxTokens + gauge,
// emits no bubble. Uses `last` (the most recent request) to match Claude gauge semantics.
function usageEvents(tu, ctx) {
  if (!tu) return [];
  const last = tu.last || tu.last_token_usage || tu.info?.last_token_usage || {};
  const input = last.inputTokens || last.input_tokens || 0;
  const cachedInput = last.cachedInputTokens ?? last.cached_input_tokens ?? 0;
  const output = last.outputTokens || last.output_tokens || 0;
  const total = last.totalTokens || last.total_tokens || 0;
  const used = total || input + output;
  if (!used) return [];
  const contextWindow = Number(tu.modelContextWindow || tu.model_context_window || tu.info?.modelContextWindow || tu.info?.model_context_window || 0);
  return [{
    type: 'assistant',
    message: {
      model: ctx.model || '',
      content: [],
      ...(contextWindow > 1000 ? { modelContextWindow: contextWindow } : {}),
      usage: {
        // Codex reports cached input as a subset of input tokens. Claude's usage shape
        // uses cache_read_input_tokens as an extra bucket, so keep it zero to avoid
        // double-counting the context gauge in the shared reducer. Preserve the native
        // Codex field separately so usage accounting can split fresh and cached input.
        input_tokens: input,
        cached_input_tokens: cachedInput,
        cache_read_input_tokens: 0,
        output_tokens: output,
        ...(total ? { total_tokens: total } : {}),
      },
    },
  }];
}

export function translateCodexNotification(note, ctx = {}) {
  const method = note?.method;
  const p = note?.params || {};
  switch (method) {
    case 'item/agentMessage/delta':
      return [{ type: 'stream_event', ...(p.itemId ? { itemId: p.itemId } : {}), event: { type: 'content_block_delta', delta: { type: 'text_delta', text: p.delta || '' } } }];
    case 'item/started':
      return startItem(p.item || {}, ctx);
    case 'item/completed':
      return completeItem(p.item || {}, ctx);
    case 'thread/tokenUsage/updated':
      return usageEvents(p.tokenUsage, ctx);
    case 'turn/completed':
      return [{ type: 'result', subtype: p.turn?.status === 'interrupted' ? 'interrupted' : 'success' }];
    case 'turn/failed':
      return [{ type: 'deck:error', error: errText(p.error) || 'Codex turn failed' }];
    case 'error':
      // willRetry: the model stream dropped and Codex is reconnecting; the turn continues.
      if (p.willRetry) {
        const details = p.error?.additionalDetails ? ` — ${p.error.additionalDetails}` : '';
        return [{ type: 'deck:retry', message: `${errText(p.error || p.message) || 'Reconnecting'}${details}` }];
      }
      return [{ type: 'deck:error', error: errText(p.message || p.error) || 'Codex error' }];
    case 'thread/closed':
      return [{ type: 'deck:closed' }];
    // thread/started is handled by the manager via buildCodexInit; ignore the duplicate here.
    default:
      return [];
  }
}

// --- Approvals (server → client requests) ---------------------------------------------
// Map a codex approval request to a deck permission-card tool name + input, and map a
// permission-card decision (behavior) back to the engine-specific reply payload.

export function approvalToolName(method) {
  if (method === 'mcpServer/elicitation/request') return 'MCP confirmation';
  if (method === 'item/commandExecution/requestApproval' || method === 'execCommandApproval') return 'Bash';
  if (method === 'item/fileChange/requestApproval' || method === 'applyPatchApproval') return 'Edit';
  if (method === 'item/permissions/requestApproval') return 'Permissions';
  if (method === 'item/tool/requestUserInput') return 'Input';
  return 'Codex';
}

export function approvalInput(method, params = {}) {
  if (method === 'mcpServer/elicitation/request') {
    return { serverName: params.serverName || 'MCP', message: params.message || '', ...(params.url ? { url: params.url } : {}) };
  }
  if (method === 'item/commandExecution/requestApproval' || method === 'execCommandApproval') {
    return { command: params.command || '', cwd: params.cwd || '', reason: params.reason || '' };
  }
  if (method === 'item/fileChange/requestApproval' || method === 'applyPatchApproval') {
    return { reason: params.reason || '', grantRoot: params.grantRoot || '' };
  }
  return { reason: params.reason || '' };
}

// behavior: 'allow' | 'deny' (from the renderer permission card) → JSON-RPC reply result.
export function approvalResult(method, behavior, params = {}) {
  const allow = behavior === 'allow';
  if (method === 'mcpServer/elicitation/request') {
    return allow
      ? { action: 'accept', ...(params.mode === 'url' ? {} : { content: {} }) }
      : { action: 'decline' };
  }
  if (method === 'execCommandApproval' || method === 'applyPatchApproval') {
    return { decision: allow ? 'approved' : 'denied' }; // legacy ReviewDecision
  }
  // v2 command / fileChange use accept | decline.
  return { decision: allow ? 'accept' : 'decline' };
}

export const isApprovalMethod = (method) =>
  typeof method === 'string'
  && (method.endsWith('requestApproval') || method === 'execCommandApproval' || method === 'applyPatchApproval'
    || method === 'mcpServer/elicitation/request');

// The permission card can collect consent, but cannot collect arbitrary form values.
export function isMcpConfirmation(params = {}) {
  if (params.mode === 'url') return typeof params.url === 'string' && /^https?:\/\//i.test(params.url);
  const schema = params.requestedSchema;
  return [undefined, 'form', 'openai/form', 'openaiForm'].includes(params.mode)
    && schema?.type === 'object'
    && schema.properties != null && typeof schema.properties === 'object'
    && !Array.isArray(schema.properties) && Object.keys(schema.properties).length === 0
    && (!schema.required || (Array.isArray(schema.required) && schema.required.length === 0));
}

// --- Dynamic tools (deck MCP exposed to codex via item/tool/call) ----------------------
// Normalize a dynamic tool's return value to a codex DynamicToolCallResponse.
// A tool's run() may return a string, or { text?, image?(base64 png), error? }.
export function dynamicToolResult(out) {
  const contentItems = [];
  let success = true;
  if (Array.isArray(out)) {
    contentItems.push({ type: 'inputText', text: normalizeToolResultText(out) });
  } else if (out && typeof out === 'object') {
    if (out.image) contentItems.push({ type: 'inputImage', imageUrl: `data:image/png;base64,${out.image}` });
    if (out.text != null) contentItems.push({ type: 'inputText', text: normalizeToolResultText(out.text) });
    else if (out.content != null) contentItems.push({ type: 'inputText', text: normalizeToolResultText(out.content) });
    if (out.error) success = false;
  } else {
    contentItems.push({ type: 'inputText', text: String(out ?? '') });
  }
  if (!contentItems.length) contentItems.push({ type: 'inputText', text: '' });
  return { contentItems, success };
}
