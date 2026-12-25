// Translate Agent Client Protocol (ACP) session updates into the Claude-shaped
// `session:event` objects that the renderer already understands (see codex-translate.js).

const TOOL_NAMES = {
  read: 'Read',
  edit: 'Edit',
  delete: 'Delete',
  move: 'Move',
  search: 'Grep',
  execute: 'Bash',
  fetch: 'WebFetch',
};
const FILE_KINDS = new Set(['read', 'edit', 'delete', 'move']);

export function acpToolName(tool = {}) {
  return TOOL_NAMES[tool.kind] || tool.title || 'Tool';
}

export function acpToolInput(tool = {}) {
  const raw = tool.rawInput;
  const input = raw && typeof raw === 'object' && !Array.isArray(raw) ? { ...raw } : raw == null ? {} : { input: raw };
  const diff = (tool.content || []).find((item) => item?.type === 'diff');
  const path = diff?.path || tool.locations?.[0]?.path;
  if (path && FILE_KINDS.has(tool.kind)) input.file_path ??= path;
  if (diff) {
    input.old_string ??= diff.oldText || '';
    input.new_string ??= diff.newText || '';
  }
  if (tool.kind === 'execute') input.command ??= tool.title || '';
  if (!Object.keys(input).length && tool.title) input.description = tool.title;
  return input;
}

export function acpToolResult(tool = {}) {
  const parts = [];
  for (const item of tool.content || []) {
    if (item?.type === 'content' && item.content?.type === 'text') parts.push(item.content.text);
    else if (item?.type === 'diff') parts.push(item.path);
  }
  if (parts.length) return parts.join('\n');
  if (tool.rawOutput == null) return '';
  return typeof tool.rawOutput === 'string' ? tool.rawOutput : JSON.stringify(tool.rawOutput, null, 2);
}

// Claude-style content (string or blocks) → ACP ContentBlock[].
export function acpPrompt(content) {
  const blocks = Array.isArray(content) ? content : [{ type: 'text', text: String(content ?? '') }];
  const prompt = [];
  for (const block of blocks) {
    if (block?.type === 'text' && block.text) prompt.push({ type: 'text', text: block.text });
    else if (block?.type === 'image' && block.source?.data) {
      prompt.push({ type: 'image', mimeType: block.source.media_type, data: block.source.data });
    }
  }
  return prompt.length ? prompt : [{ type: 'text', text: '' }];
}

// Model list of a session. Agents report it as a "model" config option, as `models`, or as
// both; only Grok's `models` carries the context window.
export function acpModels(result = {}) {
  const listed = result.models?.availableModels || [];
  const entry = (id, name) => {
    const contextWindow = listed.find((item) => item.modelId === id)?._meta?.totalContextTokens;
    return { id, name: name || id, ...(contextWindow ? { contextWindow } : {}) };
  };
  const option = (result.configOptions || []).find((item) => item.category === 'model' || item.id === 'model');
  if (option) {
    return {
      configId: option.id,
      current: option.currentValue || '',
      models: (option.options || []).flatMap((item) => item.options || [item]).map((item) => entry(item.value, item.name)),
    };
  }
  return {
    configId: '',
    current: result.models?.currentModelId || '',
    models: listed.map((item) => entry(item.modelId, item.name)),
  };
}

// Pick the narrowest option that matches the decision of the permission card.
export function acpPermissionOutcome(options = [], allowed = false) {
  const kinds = allowed ? ['allow_once', 'allow_always'] : ['reject_once', 'reject_always'];
  const option = kinds.map((kind) => options.find((item) => item.kind === kind)).find(Boolean);
  return { outcome: option ? { outcome: 'selected', optionId: option.optionId } : { outcome: 'cancelled' } };
}

// One translator per session: ACP streams text chunks and partial tool updates, while the
// chat needs complete messages and one card per tool call.
export function createAcpTranslator({ model = () => '' } = {}) {
  let text = '';
  const tools = new Map();

  function flush() {
    if (!text) return [];
    const event = { type: 'assistant', message: { model: model(), content: [{ type: 'text', text }] } };
    text = '';
    return [event];
  }

  function showTool(tool) {
    if (tool.shown) return [];
    tool.shown = true;
    return [...flush(), {
      type: 'assistant',
      message: {
        model: model(),
        content: [{ type: 'tool_use', id: tool.toolCallId, name: acpToolName(tool), input: acpToolInput(tool) }],
      },
    }];
  }

  function updateTool(update) {
    const tool = tools.get(update.toolCallId) || {};
    for (const [key, value] of Object.entries(update)) if (value != null) tool[key] = value;
    tools.set(update.toolCallId, tool);
    return tool;
  }

  return {
    flush,
    // The agent may ask for permission before the call has a card.
    permission(toolCall = {}) {
      const tool = updateTool(toolCall);
      return { card: { toolName: acpToolName(tool), input: acpToolInput(tool) }, events: showTool(tool) };
    },
    update(update = {}) {
      switch (update.sessionUpdate) {
        case 'agent_message_chunk': {
          const delta = update.content?.type === 'text' ? update.content.text : '';
          if (!delta) return [];
          text += delta;
          return [{ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: delta } } }];
        }
        case 'tool_call':
        case 'tool_call_update': {
          const tool = updateTool(update);
          const done = tool.status === 'completed' || tool.status === 'failed';
          // A pending call may still miss its kind or arguments; wait for them.
          const events = done || tool.status === 'in_progress' || (tool.kind && tool.rawInput != null) ? showTool(tool) : [];
          if (!done) return events;
          tools.delete(update.toolCallId);
          return [...events, {
            type: 'user',
            message: {
              content: [{
                type: 'tool_result',
                tool_use_id: tool.toolCallId,
                is_error: tool.status === 'failed',
                content: acpToolResult(tool),
              }],
            },
          }];
        }
        case 'usage_update':
          return update.used > 0 ? [{ type: 'deck:context', used: update.used, size: update.size || 0 }] : [];
        default:
          return [];
      }
    },
  };
}
