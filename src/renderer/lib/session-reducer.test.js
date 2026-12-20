import { describe, it, expect } from 'vitest';
import { reduceSessionEvent } from './session-reducer.js';

// minimal flat session state (like sessionState in app.js, but without DOM)
function makeState(over = {}) {
  return {
    ctxTokens: 0, ctxWindow: 200_000, model: '',
    slashCommands: [], tools: [], skills: [],
    tasks: new Map(), ctxFiles: new Set(), traceCapture: null, running: true,
    ...over,
  };
}
const kinds = (fx) => fx.map((f) => f.k);

describe('reduceSessionEvent — stream_event', () => {
  it('emits activity+streamDelta for a text delta', () => {
    const s = makeState();
    const fx = reduceSessionEvent(s, { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'hi' } } });
    expect(kinds(fx)).toEqual(['activity', 'streamDelta']);
    expect(fx[0].cat).toBe('think');
    expect(fx[1].text).toBe('hi');
  });
  it('ignores sub-agent (parent_tool_use_id) events', () => {
    const fx = reduceSessionEvent(makeState(), { type: 'stream_event', parent_tool_use_id: 'x', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'hi' } } });
    expect(fx).toEqual([]);
  });
});

describe('reduceSessionEvent — assistant', () => {
  it('accumulates context tokens from usage and emits gauge', () => {
    const s = makeState();
    const fx = reduceSessionEvent(s, { type: 'assistant', message: { usage: { input_tokens: 100, cache_read_input_tokens: 50, cache_creation_input_tokens: 10, output_tokens: 5 }, content: [] } });
    expect(s.ctxTokens).toBe(165);
    expect(kinds(fx)).toContain('gauge');
  });

  it('updates context window from explicit assistant usage metadata', () => {
    const s = makeState({ ctxWindow: 0, model: 'gpt-5-codex' });
    reduceSessionEvent(s, {
      type: 'assistant',
      message: { modelContextWindow: 258_400, usage: { input_tokens: 1000, output_tokens: 20 }, content: [] },
    });
    expect(s.ctxWindow).toBe(258_400);
    expect(s.ctxTokens).toBe(1020);
  });

  it('prefers provider total_tokens over reconstructed token buckets', () => {
    const s = makeState();
    reduceSessionEvent(s, {
      type: 'assistant',
      message: {
        usage: {
          input_tokens: 85_951,
          cache_read_input_tokens: 80_768,
          output_tokens: 748,
          total_tokens: 86_699,
        },
        content: [],
      },
    });
    expect(s.ctxTokens).toBe(86_699);
  });

  it('emits finalizeOrBubble for text blocks and tracks trace buffer', () => {
    const s = makeState({ traceCapture: { buf: '', projectId: 'p', symbol: 'foo' } });
    const fx = reduceSessionEvent(s, { type: 'assistant', message: { content: [{ type: 'text', text: 'hello' }] } });
    expect(kinds(fx)).toEqual(['finalizeOrBubble']);
    expect(fx[0].text).toBe('hello');
    expect(s.traceCapture.buf).toBe('hello\n\n');
  });

  it('passes the answering model on finalizeOrBubble (badge), falling back to s.model', () => {
    const withMsgModel = makeState({ model: 'sonnet' });
    const fx1 = reduceSessionEvent(withMsgModel, { type: 'assistant', message: { model: 'claude-opus-4-8', content: [{ type: 'text', text: 'hi' }] } });
    expect(fx1[0].model).toBe('claude-opus-4-8'); // event model wins

    const noMsgModel = makeState({ model: 'claude-haiku-4-5' });
    const fx2 = reduceSessionEvent(noMsgModel, { type: 'assistant', message: { content: [{ type: 'text', text: 'hi' }] } });
    expect(fx2[0].model).toBe('claude-haiku-4-5'); // falls back to session model
  });

  it('handles tool_use: records file, resets stream, sets activity, emits tool card', () => {
    const s = makeState();
    const fx = reduceSessionEvent(s, { type: 'assistant', message: { content: [{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: '/a/b.js' } }] } });
    expect(s.ctxFiles.has('/a/b.js')).toBe(true);
    expect(kinds(fx)).toEqual(['resetStream', 'activity', 'toolCard']);
    expect(fx[1].cat).toBe('read');
    expect(fx[2]).toMatchObject({ id: 't1', name: 'Read' });
  });

  it('does not record non-file tools into ctxFiles', () => {
    const s = makeState();
    reduceSessionEvent(s, { type: 'assistant', message: { content: [{ type: 'tool_use', id: 't', name: 'Bash', input: { command: 'ls' } }] } });
    expect(s.ctxFiles.size).toBe(0);
  });
});

describe('reduceSessionEvent — user tool_result', () => {
  it('emits a toolResult per result block', () => {
    const fx = reduceSessionEvent(makeState(), { type: 'user', message: { content: [
      { type: 'tool_result', tool_use_id: 't1', is_error: true, content: 'boom' },
    ] } });
    expect(kinds(fx)).toEqual(['toolResult']);
    expect(fx[0]).toMatchObject({ id: 't1', isError: true, content: 'boom' });
  });
});

describe('reduceSessionEvent — result (busy/freeze guard)', () => {
  it('always clears busy first and refreshes changes', () => {
    const fx = reduceSessionEvent(makeState(), { type: 'result', subtype: 'success' });
    expect(fx[0]).toEqual({ k: 'busy', value: false });
    expect(kinds(fx)).toContain('queueNext');
    expect(kinds(fx)).toContain('refreshChanges');
  });
  it('saves trace buffer and clears it', () => {
    const s = makeState({ traceCapture: { buf: '  report  ', projectId: 'p', symbol: 'sym' } });
    const fx = reduceSessionEvent(s, { type: 'result', subtype: 'success' });
    const save = fx.find((f) => f.k === 'saveTrace');
    expect(save).toMatchObject({ projectId: 'p', symbol: 'sym', md: 'report' });
    expect(s.traceCapture).toBeNull();
  });
  it('reports error subtype as a bubble', () => {
    const fx = reduceSessionEvent(makeState(), { type: 'result', subtype: 'error_max_turns' });
    const b = fx.find((f) => f.k === 'bubble');
    expect(b).toMatchObject({ cls: 'error' });
    expect(b.text).toContain('error_max_turns');
  });
});

describe('reduceSessionEvent — system/init', () => {
  it('captures slash/tools/skills/model/window and emits ui effects', () => {
    const s = makeState();
    const fx = reduceSessionEvent(s, {
      type: 'system', subtype: 'init', cwd: '/home/x', model: 'claude-opus-4-8[1m]',
      slash_commands: ['/a'], tools: ['Read'], skills: ['s1'],
      background_tasks: [{ id: 'b1', type: 'task', status: 'running', description: 'd' }],
    });
    expect(s.slashCommands).toEqual(['/a']);
    expect(s.tools).toEqual(['Read']);
    expect(s.skills).toEqual(['s1']);
    expect(s.model).toBe('claude-opus-4-8[1m]');
    expect(s.ctxWindow).toBe(1_000_000); // [1m] detected
    expect(s.tasks.get('b1')).toMatchObject({ status: 'running' });
    expect(kinds(fx)).toEqual(['commandMenu', 'tasks', 'persistModel', 'chatStatus', 'gauge', 'queueNext']);
    expect(fx.find((f) => f.k === 'chatStatus').text).toBe('/home/x · claude-opus-4-8[1m]');
  });
});

describe('reduceSessionEvent — system tasks + compact', () => {
  it('compact_boundary resets ctxTokens', () => {
    const s = makeState({ ctxTokens: 50_000 });
    const fx = reduceSessionEvent(s, { type: 'system', subtype: 'compact_boundary' });
    expect(s.ctxTokens).toBe(0);
    expect(kinds(fx)).toEqual(['info', 'gauge']);
  });
  it('task lifecycle transitions', () => {
    const s = makeState();
    reduceSessionEvent(s, { type: 'system', subtype: 'task_started', task_id: 'q', description: 'go' });
    expect(s.tasks.get('q')).toMatchObject({ status: 'running', description: 'go' });
    reduceSessionEvent(s, { type: 'system', subtype: 'task_notification', task_id: 'q', status: 'completed', output_file: '/out' });
    expect(s.tasks.get('q')).toMatchObject({ status: 'completed', outputFile: '/out' });
  });
});

describe('reduceSessionEvent — terminal/session control', () => {
  it('deck:closed clears running + busy', () => {
    const s = makeState();
    const fx = reduceSessionEvent(s, { type: 'deck:closed' });
    expect(s.running).toBe(false);
    expect(fx).toEqual([{ k: 'busy', value: false }, { k: 'info', text: 'Session ended' }]);
  });
  it('deck:error clears running + busy and bubbles the error', () => {
    const s = makeState();
    const fx = reduceSessionEvent(s, { type: 'deck:error', error: 'kaboom' });
    expect(s.running).toBe(false);
    expect(fx[0]).toEqual({ k: 'busy', value: false });
    expect(fx[1]).toMatchObject({ k: 'bubble', cls: 'error', text: 'kaboom' });
  });
  it('deck:retry keeps the session running and notes the reconnect once per turn', () => {
    const s = makeState();
    const first = reduceSessionEvent(s, { type: 'deck:retry', message: 'Reconnecting... 2/5' });
    const second = reduceSessionEvent(s, { type: 'deck:retry', message: 'Reconnecting... 3/5' });
    expect(s.running).toBe(true);
    expect(first).toEqual([{ k: 'info', text: 'Codex lost the model connection and is reconnecting (Reconnecting... 2/5)' }]);
    expect(second).toEqual([]);
    reduceSessionEvent(s, { type: 'result', subtype: 'success' });
    expect(reduceSessionEvent(s, { type: 'deck:retry', message: 'Reconnecting... 1/5' })).toHaveLength(1);
  });
  it('deck:stderr forwards text to mcpStderr effect', () => {
    const fx = reduceSessionEvent(makeState(), { type: 'deck:stderr', text: 'visit https://x' });
    expect(fx).toEqual([{ k: 'mcpStderr', text: 'visit https://x' }]);
  });
});
