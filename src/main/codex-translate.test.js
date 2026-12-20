import { describe, it, expect } from 'vitest';
import {
  translateCodexNotification,
  buildCodexInit,
  approvalToolName,
  approvalInput,
  approvalResult,
  isApprovalMethod,
  isMcpConfirmation,
  dynamicToolResult,
} from './codex-translate.js';

const ctx = { model: 'gpt-5-codex' };

describe('buildCodexInit', () => {
  it('produces a Claude-shaped system/init with session id, cwd and model', () => {
    const ev = buildCodexInit({ threadId: 't1', cwd: '/proj', model: 'gpt-5-codex', contextWindow: 272000, tools: ['debug_discover'] });
    expect(ev.type).toBe('system');
    expect(ev.subtype).toBe('init');
    expect(ev.session_id).toBe('t1');
    expect(ev.cwd).toBe('/proj');
    expect(ev.model).toBe('gpt-5-codex');
    expect(ev.modelContextWindow).toBe(272000);
    expect(ev.tools).toEqual(['debug_discover']);
    expect(ev.slash_commands).toEqual(['status']);
  });

  it('omits the context window when unknown', () => {
    const ev = buildCodexInit({ threadId: 't', cwd: '/p', model: 'm' });
    expect('modelContextWindow' in ev).toBe(false);
  });
});

describe('translateCodexNotification — assistant text streaming', () => {
  it('maps agentMessage delta to a text_delta stream event', () => {
    const out = translateCodexNotification(
      { method: 'item/agentMessage/delta', params: { delta: 'hello' } },
      ctx,
    );
    expect(out).toHaveLength(1);
    expect(out[0]).toEqual({
      type: 'stream_event',
      event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'hello' } },
    });
  });

  it('ignores agentMessage start (stream is built from deltas)', () => {
    const out = translateCodexNotification(
      { method: 'item/started', params: { item: { type: 'agentMessage', id: 'm1', text: '' } } },
      ctx,
    );
    expect(out).toEqual([]);
  });

  it('preserves commentary and final answer metadata for remote clients', () => {
    expect(translateCodexNotification({ method: 'item/started', params: { item: { type: 'agentMessage', id: 'status-1', phase: 'commentary' } } }, ctx)).toEqual([{ type: 'deck:agent-message', itemId: 'status-1', phase: 'commentary' }]);
    const delta = translateCodexNotification({ method: 'item/agentMessage/delta', params: { itemId: 'status-1', delta: 'Reading context' } }, ctx);
    expect(delta[0].itemId).toBe('status-1');
    const completed = translateCodexNotification({ method: 'item/completed', params: { item: { type: 'agentMessage', id: 'answer-1', phase: 'final_answer', text: 'Use an idempotency key.' } } }, ctx);
    expect(completed[0].message).toMatchObject({ itemId: 'answer-1', phase: 'final_answer' });
  });

  it('finalizes the bubble on agentMessage completed with the full text', () => {
    const out = translateCodexNotification(
      { method: 'item/completed', params: { item: { type: 'agentMessage', id: 'm1', text: 'hello from codex' } } },
      ctx,
    );
    expect(out).toHaveLength(1);
    expect(out[0].type).toBe('assistant');
    expect(out[0].message.content).toEqual([{ type: 'text', text: 'hello from codex' }]);
    expect(out[0].message.model).toBe('gpt-5-codex');
  });

  it('ignores the userMessage echo', () => {
    const out = translateCodexNotification(
      { method: 'item/started', params: { item: { type: 'userMessage', id: 'u1', content: [] } } },
      ctx,
    );
    expect(out).toEqual([]);
  });
});

describe('translateCodexNotification — tool cards', () => {
  it('opens a Bash tool card when a command execution starts', () => {
    const out = translateCodexNotification(
      { method: 'item/started', params: { item: { type: 'commandExecution', id: 'c1', command: 'ls -la', cwd: '/proj' } } },
      ctx,
    );
    const block = out[0].message.content[0];
    expect(block.type).toBe('tool_use');
    expect(block.id).toBe('c1');
    expect(block.name).toBe('Bash');
    expect(block.input).toEqual({ command: 'ls -la', cwd: '/proj' });
  });

  it('completes a command card with output and success flag', () => {
    const out = translateCodexNotification(
      { method: 'item/completed', params: { item: { type: 'commandExecution', id: 'c1', aggregatedOutput: 'file.txt\n', exitCode: 0, status: 'completed' } } },
      ctx,
    );
    const block = out[0].message.content[0];
    expect(out[0].type).toBe('user');
    expect(block.type).toBe('tool_result');
    expect(block.tool_use_id).toBe('c1');
    expect(block.is_error).toBe(false);
    expect(block.content).toBe('file.txt\n');
  });

  it('marks a non-zero exit code as an error', () => {
    const out = translateCodexNotification(
      { method: 'item/completed', params: { item: { type: 'commandExecution', id: 'c2', aggregatedOutput: 'boom', exitCode: 1, status: 'failed' } } },
      ctx,
    );
    expect(out[0].message.content[0].is_error).toBe(true);
  });

  it('maps a file change to an Edit tool card and a diff result', () => {
    const start = translateCodexNotification(
      { method: 'item/started', params: { item: { type: 'fileChange', id: 'f1', changes: [{ path: 'a.js', kind: 'update', diff: '@@ -1 +1 @@' }], status: 'inProgress' } } },
      ctx,
    );
    expect(start[0].message.content[0].name).toBe('Edit');
    expect(start[0].message.content[0].input.file_path).toBe('a.js');
    expect(start[0].message.content[0].input.changes).toEqual([{ path: 'a.js', kind: 'update' }]);
    const done = translateCodexNotification(
      { method: 'item/completed', params: { item: { type: 'fileChange', id: 'f1', changes: [{ path: 'a.js', diff: '@@ -1 +1 @@' }], status: 'completed' } } },
      ctx,
    );
    expect(done[0].message.content[0].is_error).toBe(false);
    expect(done[0].message.content[0].content).toContain('@@');
  });

  it('names an mcp tool card server/tool', () => {
    const out = translateCodexNotification(
      { method: 'item/started', params: { item: { type: 'mcpToolCall', id: 'x', server: 'github', tool: 'search', arguments: { q: 'foo' } } } },
      ctx,
    );
    expect(out[0].message.content[0].name).toBe('github/search');
    expect(out[0].message.content[0].input).toEqual({ q: 'foo' });
  });

  it('flattens structured MCP result blocks into readable text', () => {
    const out = translateCodexNotification(
      {
        method: 'item/completed',
        params: {
          item: {
            type: 'mcpToolCall',
            id: 'x',
            result: { content: [{ type: 'input_text', text: 'first\n' }, { type: 'input_text', text: 'second' }] },
          },
        },
      },
      ctx,
    );
    expect(out[0].message.content[0].content).toBe('first\nsecond');
  });
});

describe('translateCodexNotification — token usage and lifecycle', () => {
  it('emits an empty-content assistant carrying usage for the gauge', () => {
    const out = translateCodexNotification(
      { method: 'thread/tokenUsage/updated', params: { tokenUsage: { last: { inputTokens: 1000, cachedInputTokens: 200, outputTokens: 50 } } } },
      ctx,
    );
    expect(out).toHaveLength(1);
    expect(out[0].type).toBe('assistant');
    expect(out[0].message.content).toEqual([]);
    expect(out[0].message.usage).toEqual({
      input_tokens: 1000, cached_input_tokens: 200, cache_read_input_tokens: 0, output_tokens: 50,
    });
  });

  it('accepts persisted snake_case Codex token usage shape', () => {
    const out = translateCodexNotification(
      {
        method: 'thread/tokenUsage/updated',
        params: {
          tokenUsage: {
            info: {
              model_context_window: 258400,
              last_token_usage: {
                input_tokens: 17663,
                cached_input_tokens: 2432,
                output_tokens: 17,
                total_tokens: 17680,
              },
            },
          },
        },
      },
      ctx,
    );
    expect(out[0].message.modelContextWindow).toBe(258400);
    expect(out[0].message.usage).toEqual({
      input_tokens: 17663, cached_input_tokens: 2432, cache_read_input_tokens: 0,
      output_tokens: 17, total_tokens: 17680,
    });
  });

  it('ignores total-only Codex token usage because it is cumulative, not context size', () => {
    const out = translateCodexNotification(
      {
        method: 'thread/tokenUsage/updated',
        params: {
          tokenUsage: {
            info: {
              total_token_usage: {
                input_tokens: 489901,
                cached_input_tokens: 388864,
                output_tokens: 3488,
                total_tokens: 493389,
              },
            },
          },
        },
      },
      ctx,
    );
    expect(out).toEqual([]);
  });

  it('ignores a zero-usage update', () => {
    const out = translateCodexNotification(
      { method: 'thread/tokenUsage/updated', params: { tokenUsage: { last: {} } } },
      ctx,
    );
    expect(out).toEqual([]);
  });

  it('maps turn completed to a successful result', () => {
    const out = translateCodexNotification({ method: 'turn/completed', params: { turn: { status: 'completed' } } }, ctx);
    expect(out).toEqual([{ type: 'result', subtype: 'success' }]);
  });

  it('maps turn failure and error to deck:error', () => {
    expect(translateCodexNotification({ method: 'turn/failed', params: { error: { message: 'nope' } } }, ctx)[0])
      .toEqual({ type: 'deck:error', error: 'nope' });
    expect(translateCodexNotification({ method: 'error', params: { message: 'bad' } }, ctx)[0])
      .toEqual({ type: 'deck:error', error: 'bad' });
  });

  it('maps a retried stream error to a non-fatal reconnect notice with its reason', () => {
    const out = translateCodexNotification({ method: 'error', params: {
      threadId: 't', turnId: 'u', willRetry: true,
      error: { message: 'Reconnecting... 2/5', additionalDetails: 'stream disconnected before completion' },
    } }, ctx);
    expect(out).toEqual([{ type: 'deck:retry', message: 'Reconnecting... 2/5 — stream disconnected before completion' }]);
  });

  it('ignores unrelated notifications', () => {
    expect(translateCodexNotification({ method: 'mcpServer/startupStatus/updated', params: {} }, ctx)).toEqual([]);
    expect(translateCodexNotification({ method: 'thread/started', params: { thread: { id: 't' } } }, ctx)).toEqual([]);
  });
});

describe('approval mapping', () => {
  it('maps MCP confirmation requests and responses using the MCP protocol', () => {
    const method = 'mcpServer/elicitation/request';
    const params = { serverName: 'playwright', mode: 'form', message: 'Allow browser access?', requestedSchema: { type: 'object', properties: {} } };
    expect(isApprovalMethod(method)).toBe(true);
    expect(approvalToolName(method)).toBe('MCP confirmation');
    expect(approvalInput(method, params)).toEqual({ serverName: 'playwright', message: 'Allow browser access?' });
    expect(approvalResult(method, 'allow', params)).toEqual({ action: 'accept', content: {} });
    expect(approvalResult(method, 'deny', params)).toEqual({ action: 'decline' });
    expect(isMcpConfirmation(params)).toBe(true);
  });

  it('preserves URL consent and refuses forms needing user data', () => {
    const method = 'mcpServer/elicitation/request';
    const params = { serverName: 'service', mode: 'url', message: 'Sign in', url: 'https://example.com/auth' };
    expect(isMcpConfirmation(params)).toBe(true);
    expect(approvalInput(method, params).url).toBe(params.url);
    expect(approvalResult(method, 'allow', params)).toEqual({ action: 'accept' });
    expect(isMcpConfirmation({ mode: 'url', url: 'javascript:alert(1)' })).toBe(false);
    expect(isMcpConfirmation({ mode: 'form', requestedSchema: { type: 'object', properties: { name: { type: 'string' } } } })).toBe(false);
    expect(isMcpConfirmation({ mode: 'form', requestedSchema: { type: 'object', properties: {}, required: ['name'] } })).toBe(false);
    expect(isMcpConfirmation({ mode: 'unknown' })).toBe(false);
  });

  it('recognizes approval request methods', () => {
    expect(isApprovalMethod('item/commandExecution/requestApproval')).toBe(true);
    expect(isApprovalMethod('item/fileChange/requestApproval')).toBe(true);
    expect(isApprovalMethod('execCommandApproval')).toBe(true);
    expect(isApprovalMethod('applyPatchApproval')).toBe(true);
    expect(isApprovalMethod('item/completed')).toBe(false);
  });

  it('maps approval methods to tool names', () => {
    expect(approvalToolName('item/commandExecution/requestApproval')).toBe('Bash');
    expect(approvalToolName('item/fileChange/requestApproval')).toBe('Edit');
    expect(approvalToolName('execCommandApproval')).toBe('Bash');
    expect(approvalToolName('applyPatchApproval')).toBe('Edit');
  });

  it('builds a permission card input for a command approval', () => {
    expect(approvalInput('item/commandExecution/requestApproval', { command: 'rm x', cwd: '/p', reason: 'cleanup' }))
      .toEqual({ command: 'rm x', cwd: '/p', reason: 'cleanup' });
  });

  it('maps allow/deny to v2 accept/decline', () => {
    expect(approvalResult('item/commandExecution/requestApproval', 'allow')).toEqual({ decision: 'accept' });
    expect(approvalResult('item/fileChange/requestApproval', 'deny')).toEqual({ decision: 'decline' });
  });

  it('maps allow/deny to legacy approved/denied', () => {
    expect(approvalResult('execCommandApproval', 'allow')).toEqual({ decision: 'approved' });
    expect(approvalResult('applyPatchApproval', 'deny')).toEqual({ decision: 'denied' });
  });
});

describe('dynamicToolResult', () => {
  it('wraps a plain string as one inputText content item', () => {
    expect(dynamicToolResult('hello')).toEqual({ contentItems: [{ type: 'inputText', text: 'hello' }], success: true });
  });

  it('emits an inputImage + text and stays successful', () => {
    const r = dynamicToolResult({ image: 'BASE64', text: 'shot of page' });
    expect(r.success).toBe(true);
    expect(r.contentItems[0]).toEqual({ type: 'inputImage', imageUrl: 'data:image/png;base64,BASE64' });
    expect(r.contentItems[1]).toEqual({ type: 'inputText', text: 'shot of page' });
  });

  it('marks success=false when the tool reports an error', () => {
    const r = dynamicToolResult({ text: 'not found', error: true });
    expect(r.success).toBe(false);
    expect(r.contentItems).toEqual([{ type: 'inputText', text: 'not found' }]);
  });

  it('accepts structured content arrays without object placeholders', () => {
    expect(dynamicToolResult([
      { type: 'input_text', text: 'one\n' },
      { type: 'input_text', text: 'two' },
    ])).toEqual({ contentItems: [{ type: 'inputText', text: 'one\ntwo' }], success: true });
  });

  it('always returns at least one content item', () => {
    expect(dynamicToolResult({}).contentItems).toEqual([{ type: 'inputText', text: '' }]);
    expect(dynamicToolResult(null).contentItems).toEqual([{ type: 'inputText', text: '' }]);
  });
});
