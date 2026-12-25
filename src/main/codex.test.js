import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CodexManager,
  conflictApprovalBehavior,
  semanticReviewApprovalBehavior,
  taskMetadataApprovalBehavior,
  codexHistoryFromJsonl,
  codexModelsFromCatalog,
  codexSessionBucketState,
  dynamicToolsInstructions,
  dynamicToolsSignature,
  readCodexHistoryTail,
} from './codex.js';

const line = (payload) => JSON.stringify({ timestamp: '2026-06-10T00:00:00.000Z', type: 'response_item', payload });
const tempDirs = [];

describe('MCP confirmations', () => {
  const request = {
    id: 71,
    method: 'mcpServer/elicitation/request',
    params: {
      threadId: 'thread-1', serverName: 'playwright', mode: 'form',
      message: 'Allow browser access?', requestedSchema: { type: 'object', properties: {} },
    },
  };

  function setup(requestPermission) {
    const manager = new CodexManager({ emit: vi.fn(), requestPermission });
    manager.threadToProject.set('thread-1', 'project-1');
    manager.sessions.set('project-1', { project: {} });
    manager._reply = vi.fn();
    // Unknown threads are looked up on the app-server; there is none in tests.
    manager._request = vi.fn().mockRejectedValue(new Error('no app-server'));
    return manager;
  }

  it('waits for the Helmdeck permission card before accepting a Playwright confirmation', async () => {
    let respond;
    const permission = vi.fn(() => new Promise((resolve) => { respond = resolve; }));
    const manager = setup(permission);
    const pending = manager._onServerRequest(request);
    expect(permission).toHaveBeenCalledWith(expect.objectContaining({
      requestId: 'codex:71', projectId: 'project-1', toolName: 'MCP confirmation',
      input: { serverName: 'playwright', message: 'Allow browser access?' },
    }));
    expect(manager._reply).not.toHaveBeenCalled();
    respond({ behavior: 'allow' });
    await pending;
    expect(manager._reply).toHaveBeenCalledWith(71, { action: 'accept', content: {} });
  });

  it.each(['deny', 'error'])('returns a valid decline when the card result is %s', async (behavior) => {
    const permission = vi.fn(async () => {
      if (behavior === 'error') throw new Error('window unavailable');
      return { behavior };
    });
    const manager = setup(permission);
    await manager._onServerRequest(request);
    expect(manager._reply).toHaveBeenCalledWith(71, { action: 'decline' });
  });

  it.each(['missing', 'remote', 'headless'])('does not ask for browser consent in a %s session', async (kind) => {
    const permission = vi.fn();
    const manager = setup(permission);
    if (kind === 'missing') manager.threadToProject.clear();
    if (kind === 'remote') manager.sessions.set('project-1', { project: { restrictedToolPrefix: 'ext_' } });
    if (kind === 'headless') manager.sessions.set('project-1', { headless: true });
    await manager._onServerRequest(request);
    expect(permission).not.toHaveBeenCalled();
    expect(manager._reply).toHaveBeenCalledWith(71, { action: 'decline' });
  });

  it('reports unsupported data forms instead of accepting empty user input', async () => {
    const permission = vi.fn();
    const manager = setup(permission);
    await manager._onServerRequest({ ...request, params: {
      ...request.params, requestedSchema: { type: 'object', properties: { name: { type: 'string' } } },
    } });
    expect(permission).not.toHaveBeenCalled();
    expect(manager._reply).toHaveBeenCalledWith(71, { action: 'decline' });
    expect(manager.emit).toHaveBeenCalledWith('project-1', expect.objectContaining({ type: 'deck:error' }));
  });
});

describe('sub-agent approvals', () => {
  const request = { id: 90, method: 'item/commandExecution/requestApproval', params: { threadId: 'child', command: 'cat .codex/rules/index.md', cwd: '/w' } };

  function setup(threads) {
    const requestPermission = vi.fn(async () => ({ behavior: 'allow' }));
    const manager = new CodexManager({ emit: vi.fn(), requestPermission });
    manager.threadToProject.set('root', 'project-1');
    manager.sessions.set('project-1', { project: {}, threadId: 'root' });
    manager._reply = vi.fn();
    manager._request = vi.fn(async (method, { threadId }) => {
      if (method !== 'thread/read' || !threads[threadId]) throw new Error('thread not found');
      return { thread: threads[threadId] };
    });
    return { manager, requestPermission };
  }

  it('asks in the parent chat for a nested reviewer instead of auto-rejecting it', async () => {
    const { manager, requestPermission } = setup({
      child: { id: 'child', agentNickname: 'Parfit', source: { subAgent: { thread_spawn: { parent_thread_id: 'mid', depth: 2 } } } },
      mid: { id: 'mid', parentThreadId: 'root' },
    });
    await manager._onServerRequest(request);
    await manager._onServerRequest({ ...request, id: 91 });
    expect(requestPermission).toHaveBeenCalledWith(expect.objectContaining({
      projectId: 'project-1', toolName: 'Bash', decisionReason: 'Requested by sub-agent Parfit',
    }));
    expect(manager._reply.mock.calls).toEqual([[90, { decision: 'accept' }], [91, { decision: 'accept' }]]);
    expect(manager._request).toHaveBeenCalledTimes(2);

    manager.stop('project-1');
    expect(manager.subagentThreads.size).toBe(0);
  });

  it('still declines a thread that does not belong to any Helmdeck session', async () => {
    const { manager, requestPermission } = setup({ child: { id: 'child', parentThreadId: 'foreign' } });
    await manager._onServerRequest(request);
    expect(requestPermission).not.toHaveBeenCalled();
    expect(manager._reply).toHaveBeenCalledWith(90, { decision: 'decline' });
  });
});

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('readCodexHistoryTail', () => {
  it('bounds history reads and drops the partial first JSONL record', () => {
    const dir = mkdtempSync(join(tmpdir(), 'deck-codex-history-'));
    tempDirs.push(dir);
    const file = join(dir, 'session.jsonl');
    writeFileSync(file, [
      JSON.stringify({ ignored: 'x'.repeat(128) }),
      JSON.stringify({ kept: 1 }),
      JSON.stringify({ kept: 2 }),
      '',
    ].join('\n'));

    const tail = readCodexHistoryTail(file, 50);

    expect(tail).toBe(`${JSON.stringify({ kept: 1 })}\n${JSON.stringify({ kept: 2 })}\n`);
    expect(Buffer.byteLength(tail)).toBeLessThanOrEqual(50);
  });
});

describe('Codex session buckets', () => {
  it('restricts extension-driven threads to read-only and their own tools', () => {
    const manager = new CodexManager({
      emit: () => {},
      dynamicTools: [
        { name: 'ext_search_files', description: 'Search', inputSchema: { type: 'object' }, run: () => {} },
        { name: 'kb_search', description: 'Host knowledge base', inputSchema: { type: 'object' }, run: () => {} },
      ],
    });
    const params = manager._threadParams({ dir: '/tmp/remote-project', restrictedToolPrefix: 'ext_' });
    expect(params.approvalPolicy).toBe('never');
    expect(params.sandbox).toBe('read-only');
    expect(params.dynamicTools.map((tool) => tool.name)).toEqual(['ext_search_files']);
    expect(params.developerInstructions).toContain('ASD-STE100');
    expect(params.developerInstructions).not.toContain('Subagent delegation (only when it pays off)');
  });

  it('opens a secure project with gateway tools and carries over the previous transcript', async () => {
    const run = vi.fn(async () => ({ text: 'masked result' }));
    const checkTool = vi.fn((name) => name === 'browser_read' ? { message: 'blocked' } : null);
    const gateway = {
      prompt: 'Use the secure gateway',
      checkTool,
      codexTools: [
        { name: 'secure_sql', description: 'Read SQL', inputSchema: { type: 'object' }, run },
        { name: 'secure_logs', description: 'Read logs', inputSchema: { type: 'object' }, run },
      ],
    };
    const readBrowser = vi.fn();
    const manager = new CodexManager({
      emit: vi.fn(),
      requestPermission: vi.fn(),
      makeSecureGateway: (project) => project.id === 'secure' ? gateway : null,
      dynamicTools: [
        { name: 'browser_read', description: 'Read', inputSchema: { type: 'object' }, run: readBrowser },
      ],
      rolloverContext: () => 'previous chat transcript',
      findSessionFile: () => null,
    });
    manager._ensureReady = async () => {};
    manager._request = vi.fn(async (_method, params) => ({ thread: { id: params.cwd } }));
    manager._reply = vi.fn();
    await manager.start({
      id: 'secure', dir: '/secure', lastCodexThreadId: 'old', codexToolSignature: 'browser_read',
    }, { resume: true });
    const [method, params] = manager._request.mock.calls[0];
    expect(method).toBe('thread/start');
    expect(params.developerInstructions).toContain('previous chat transcript');
    expect(params.config.mcp_servers.datadog.enabled).toBe(false);
    expect(params.dynamicTools.map((tool) => tool.name)).toEqual(expect.arrayContaining(['secure_sql', 'secure_logs']));
    await manager.start({ id: 'plain', dir: '/plain' });
    expect(manager._request.mock.calls[1][1].dynamicTools.map((tool) => tool.name)).not.toContain('secure_sql');

    manager._onToolCall(1, { threadId: '/secure', tool: 'secure_sql', arguments: { env: 'prod' } });
    manager._onToolCall(2, { threadId: '/plain', tool: 'secure_sql' });
    manager._onToolCall(3, { threadId: '/secure', tool: 'browser_read' });
    await vi.waitFor(() => expect(manager._reply).toHaveBeenCalledTimes(3));
    expect(run).toHaveBeenCalledExactlyOnceWith({ env: 'prod' }, 'secure');
    expect(readBrowser).not.toHaveBeenCalled();
    expect(manager._reply.mock.calls).toEqual(expect.arrayContaining([
      [1, { success: true, contentItems: [{ type: 'inputText', text: 'masked result' }] }],
      [2, { success: false, contentItems: [{ type: 'inputText', text: 'Tool "secure_sql" is not available.' }] }],
      [3, { success: false, contentItems: [{ type: 'inputText', text: 'blocked' }] }],
    ]));
  });

  it('marks a thread for rollover when its JSONL reaches the bucket limit', () => {
    expect(codexSessionBucketState('thread-1', {
      maxBytes: 128,
      findSessionFile: () => '/sessions/thread-1.jsonl',
      statFile: () => ({ size: 128 }),
    })).toEqual({
      rollover: true,
      file: '/sessions/thread-1.jsonl',
      bytes: 128,
      maxBytes: 128,
    });
  });

  it('starts an oversized resumed thread in a new text-only bucket', async () => {
    const persisted = [];
    const requests = [];
    const manager = new CodexManager({
      emit: () => {},
      persistThread: (...args) => persisted.push(args),
      rolloverContext: () => 'bounded text transcript',
      sessionBucketBytes: 128,
      findSessionFile: () => '/sessions/old-thread.jsonl',
      statFile: () => ({ size: 256 }),
    });
    manager._ensureReady = async () => {};
    manager._request = async (method, params) => {
      requests.push({ method, params });
      return { thread: { id: 'new-thread' }, model: 'gpt-test' };
    };
    const toolSignature = dynamicToolsSignature(manager.dynamicTools);

    const result = await manager.start({
      id: 'project-1',
      dir: '/repo',
      lastCodexThreadId: 'old-thread',
      codexToolSignature: toolSignature,
      codexModel: 'gpt-test',
    }, { resume: true, systemPrompt: 'agent instructions' });

    expect(requests.map((request) => request.method)).toEqual(['thread/start']);
    expect(requests[0].params.developerInstructions).toContain('bounded text transcript');
    expect(requests[0].params.developerInstructions).toContain('Simple implementation by default');
    expect(requests[0].params.developerInstructions).toContain('Subagent delegation (only when it pays off)');
    expect(requests[0].params.developerInstructions).toContain('ASD-STE100');
    expect(requests[0].params.developerInstructions).toContain('Images are intentionally not embedded again');
    expect(result).toEqual({ resumed: false, rolledOver: true, threadId: 'new-thread' });
    expect(persisted).toEqual([['project-1', 'new-thread', toolSignature]]);
  });

  it('rolls an active oversized bucket before starting the next turn', async () => {
    const requests = [];
    const manager = new CodexManager({
      emit: () => {},
      persistThread: () => {},
      rolloverContext: () => 'current Helmdeck transcript',
      sessionBucketBytes: 128,
      findSessionFile: () => '/sessions/old-thread.jsonl',
      statFile: () => ({ size: 256 }),
    });
    manager.sessions.set('project-1', {
      threadId: 'old-thread',
      model: 'gpt-test',
      effort: 'high',
      serviceTier: '',
      contextWindow: 0,
      project: { id: 'project-1', dir: '/repo' },
      systemPrompt: 'agent instructions',
      toolSignature: dynamicToolsSignature(manager.dynamicTools),
    });
    manager.threadToProject.set('old-thread', 'project-1');
    manager._request = async (method, params) => {
      requests.push({ method, params });
      if (method === 'thread/start') return { thread: { id: 'new-thread' } };
      return {};
    };

    await manager.send('project-1', 'continue');

    expect(requests.map((request) => request.method)).toEqual([
      'thread/start',
      'thread/unsubscribe',
      'turn/start',
    ]);
    expect(requests[2].params.threadId).toBe('new-thread');
    expect(requests[2].params.input[0].text).toBe('continue');
  });
});

describe('Codex conversation restore', () => {
  function setup() {
    const emit = vi.fn();
    const persistThread = vi.fn();
    const manager = new CodexManager({
      emit,
      persistThread,
      dynamicTools: [{ name: 'ext_read_file', description: 'Read', inputSchema: { type: 'object' } }],
      findSessionFile: () => null,
    });
    manager._ensureReady = vi.fn().mockResolvedValue();
    manager._request = vi.fn().mockResolvedValue({ thread: { id: 'saved-thread' }, model: 'gpt-test' });
    const project = {
      id: 'restore-project', dir: '/repo', lastCodexThreadId: 'saved-thread',
      codexToolSignature: 'AskUserQuestion',
    };
    return { manager, project, emit, persistThread };
  }

  it('restores the same conversation after new Helmdeck tools are added', async () => {
    const { manager, project, emit, persistThread } = setup();

    expect(await manager.start(project, { resume: true })).toEqual({
      resumed: true, rolledOver: false, threadId: 'saved-thread',
    });
    expect(manager._request).toHaveBeenCalledExactlyOnceWith('thread/resume', expect.objectContaining({ threadId: 'saved-thread' }));
    expect(manager._request.mock.calls[0][1]).not.toHaveProperty('dynamicTools');
    expect(persistThread).toHaveBeenCalledWith(project.id, 'saved-thread', 'AskUserQuestion');
    expect(emit.mock.calls.at(-1)[1].tools).toEqual(['AskUserQuestion']);
    await manager.send(project.id, 'continue the task');
    expect(manager._request).toHaveBeenLastCalledWith('turn/start', expect.objectContaining({ threadId: 'saved-thread' }));
  });

  it('restores older projects without a saved tool signature', async () => {
    const { manager, project } = setup();
    delete project.codexToolSignature;
    expect(await manager.start(project, { resume: true })).toMatchObject({ resumed: true, threadId: 'saved-thread' });
    expect(manager._request.mock.calls[0][0]).toBe('thread/resume');
  });

  it('keeps the saved conversation and permits retry when resume fails', async () => {
    const { manager, project, emit, persistThread } = setup();
    manager._request.mockRejectedValueOnce(Object.assign(new Error('temporary server failure'), { code: -32600 }));

    await expect(manager.start(project, { resume: true })).rejects.toThrow('Could not restore Codex thread saved-thread');
    expect(manager._request.mock.calls.map(([method]) => method)).toEqual(['thread/resume']);
    expect(persistThread).not.toHaveBeenCalled();
    expect(manager.has(project.id)).toBe(false);
    expect(project.lastCodexThreadId).toBe('saved-thread');
    expect(emit).toHaveBeenCalledWith(project.id, expect.objectContaining({ type: 'deck:error' }));

    expect(await manager.start(project, { resume: true })).toMatchObject({ resumed: true, threadId: 'saved-thread' });
  });

  it('rejects an invalid resume response without replacing the saved id', async () => {
    const { manager, project, persistThread } = setup();
    manager._request.mockResolvedValueOnce({ thread: {} });
    await expect(manager.start(project, { resume: true })).rejects.toThrow('did not return a thread id');
    expect(persistThread).not.toHaveBeenCalled();
    expect(manager.has(project.id)).toBe(false);
  });

  it('reports the current session when returning to a running chat', async () => {
    const { manager, project } = setup();
    await manager.start(project, { resume: true });
    expect(await manager.start(project, { resume: true })).toEqual({ resumed: true, rolledOver: false, threadId: 'saved-thread' });
    expect(manager._request).toHaveBeenCalledTimes(1);
  });

  it('shares one restore between simultaneous start requests', async () => {
    const { manager, project, emit, persistThread } = setup();
    const starts = await Promise.all([
      manager.start(project, { resume: true }),
      manager.start(project, { resume: true }),
    ]);

    expect(starts[0]).toBe(starts[1]);
    expect(manager._request).toHaveBeenCalledTimes(1);
    expect(persistThread).toHaveBeenCalledTimes(1);
    expect(emit).toHaveBeenCalledTimes(1);
  });

  it('continues on a native fork when another writer owns the saved thread', async () => {
    const { manager, project, emit, persistThread } = setup();
    manager._request
      .mockRejectedValueOnce(Object.assign(new Error('thread saved-thread already has an active writer'), { code: -32600 }))
      .mockResolvedValueOnce({ thread: { id: 'recovered-thread' }, model: 'gpt-test' });

    const [started, parallel] = await Promise.all([
      manager.start(project, { resume: true, model: 'gpt-test' }),
      manager.start(project, { resume: true, model: 'gpt-test' }),
    ]);

    expect(parallel).toBe(started);
    expect(started).toEqual({ resumed: true, rolledOver: false, threadId: 'recovered-thread' });
    expect(manager._request.mock.calls.map(([method]) => method)).toEqual(['thread/resume', 'thread/fork']);
    expect(manager._request.mock.calls[1][1]).toEqual(manager._request.mock.calls[0][1]);
    expect(persistThread).toHaveBeenCalledExactlyOnceWith(project.id, 'recovered-thread', 'AskUserQuestion');
    expect(manager.threadToProject.has('saved-thread')).toBe(false);
    expect(emit).toHaveBeenCalledTimes(1);
    await manager.send(project.id, 'continue the task');
    expect(manager._request).toHaveBeenLastCalledWith('turn/start', expect.objectContaining({
      threadId: 'recovered-thread',
      input: [expect.objectContaining({ text: 'continue the task' })],
    }));
  });

  it('keeps the saved thread and reports one error if recovery fails', async () => {
    const { manager, project, emit, persistThread } = setup();
    manager._request
      .mockRejectedValueOnce(Object.assign(new Error('thread saved-thread already has an active writer'), { code: -32600 }))
      .mockRejectedValueOnce(new Error('fork could not read saved history'));

    const starts = await Promise.allSettled([
      manager.start(project, { resume: true }),
      manager.start(project, { resume: true }),
    ]);
    expect(starts.map(({ status }) => status)).toEqual(['rejected', 'rejected']);
    expect(emit).toHaveBeenCalledExactlyOnceWith(project.id, expect.objectContaining({
      type: 'deck:error',
      error: expect.stringContaining('fork could not read saved history'),
    }));
    expect(persistThread).not.toHaveBeenCalled();
    expect(manager.has(project.id)).toBe(false);

    expect(await manager.start(project, { resume: true })).toMatchObject({ threadId: 'saved-thread' });
  });

  it('starts a new conversation when a fresh start is explicitly requested', async () => {
    const { manager, project } = setup();
    manager._request.mockResolvedValueOnce({ thread: { id: 'fresh-thread' } });
    expect(await manager.start(project, { resume: false })).toMatchObject({ resumed: false, threadId: 'fresh-thread' });
    expect(manager._request).toHaveBeenCalledWith('thread/start', expect.objectContaining({ dynamicTools: expect.any(Array) }));
  });
});

describe('codexHistoryFromJsonl', () => {
  it('converts persisted Codex user and assistant messages to Claude-shaped history', () => {
    const jsonl = [
      line({ type: 'message', role: 'developer', content: [{ type: 'input_text', text: 'hidden instructions' }] }),
      line({ type: 'message', role: 'user', content: [{ type: 'input_text', text: '[Engine handoff: hidden]' }] }),
      line({ type: 'message', role: 'user', content: [{ type: 'input_text', text: 'hello' }] }),
      line({ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'hi' }] }),
    ].join('\n');

    expect(codexHistoryFromJsonl(jsonl, { model: 'gpt-5-codex' })).toEqual([
      { type: 'user', message: { content: 'hello' } },
      { type: 'assistant', message: { model: 'gpt-5-codex', content: [{ type: 'text', text: 'hi' }] } },
    ]);
  });

  it('replays function call tool cards and results by call id', () => {
    const jsonl = [
      line({ type: 'function_call', name: 'exec_command', call_id: 'call_1', arguments: '{"cmd":"pwd","workdir":"/repo"}' }),
      line({ type: 'function_call_output', call_id: 'call_1', output: '/repo\n' }),
    ].join('\n');

    expect(codexHistoryFromJsonl(jsonl, { model: 'gpt-5-codex' })).toEqual([
      {
        type: 'assistant',
        message: {
          model: 'gpt-5-codex',
          content: [{ type: 'tool_use', id: 'call_1', name: 'exec_command', input: { cmd: 'pwd', workdir: '/repo' } }],
        },
      },
      {
        type: 'user',
        message: { content: [{ type: 'tool_result', tool_use_id: 'call_1', content: '/repo\n', is_error: false }] },
      },
    ]);
  });

  it('replays custom tool calls and does not duplicate patch_apply_end when output exists', () => {
    const jsonl = [
      line({ type: 'custom_tool_call', name: 'apply_patch', call_id: 'call_patch', input: '*** Begin Patch\n*** End Patch\n' }),
      JSON.stringify({
        type: 'event_msg',
        payload: { type: 'patch_apply_end', call_id: 'call_patch', stdout: 'fallback', stderr: '', success: true },
      }),
      line({ type: 'custom_tool_call_output', call_id: 'call_patch', output: 'Exit code: 0\nSuccess' }),
    ].join('\n');

    expect(codexHistoryFromJsonl(jsonl, { model: 'gpt-5-codex' })).toEqual([
      {
        type: 'assistant',
        message: {
          model: 'gpt-5-codex',
          content: [{ type: 'tool_use', id: 'call_patch', name: 'apply_patch', input: { input: '*** Begin Patch\n*** End Patch\n' } }],
        },
      },
      {
        type: 'user',
        message: { content: [{ type: 'tool_result', tool_use_id: 'call_patch', content: 'Exit code: 0\nSuccess', is_error: false }] },
      },
    ]);
  });

  it('uses patch_apply_end as a fallback result when Codex omits custom output', () => {
    const jsonl = [
      line({ type: 'custom_tool_call', name: 'apply_patch', call_id: 'call_patch', input: 'patch' }),
      JSON.stringify({
        type: 'event_msg',
        payload: { type: 'patch_apply_end', call_id: 'call_patch', stdout: '', stderr: 'bad patch', success: false },
      }),
    ].join('\n');

    expect(codexHistoryFromJsonl(jsonl, { model: 'gpt-5-codex' })[1]).toEqual({
      type: 'user',
      message: { content: [{ type: 'tool_result', tool_use_id: 'call_patch', content: 'bad patch', is_error: true }] },
    });
  });

  it('restores structured custom tool output as text instead of object placeholders', () => {
    const jsonl = [
      line({ type: 'custom_tool_call', name: 'exec', call_id: 'call_exec', input: 'text(result)' }),
      line({
        type: 'custom_tool_call_output',
        call_id: 'call_exec',
        output: [
          { type: 'input_text', text: 'Script completed\nOutput:\n' },
          { type: 'input_text', text: 'real output\n' },
        ],
      }),
    ].join('\n');

    expect(codexHistoryFromJsonl(jsonl, { model: 'gpt-5.6-sol' })[1].message.content[0].content)
      .toBe('Script completed\nOutput:\nreal output\n');
  });

  it('replays Codex token_count metadata for context gauge restore', () => {
    const jsonl = JSON.stringify({
      type: 'event_msg',
      payload: {
        type: 'token_count',
        info: {
          last_token_usage: { input_tokens: 85951, cached_input_tokens: 80768, output_tokens: 748, total_tokens: 86699 },
          model_context_window: 258400,
        },
      },
    });

    expect(codexHistoryFromJsonl(jsonl, { model: 'gpt-5-codex' })).toEqual([{
      type: 'assistant',
      message: {
        model: 'gpt-5-codex',
        content: [],
        modelContextWindow: 258400,
        usage: {
          input_tokens: 85951,
          cached_input_tokens: 80768,
          cache_read_input_tokens: 0,
          output_tokens: 748,
          total_tokens: 86699,
          model_context_window: 258400,
        },
      },
    }]);
  });
});

describe('dynamicToolsInstructions', () => {
  it('tells Codex not to use tool_search as proof that Helmdeck debugger tools are absent', () => {
    const text = dynamicToolsInstructions([
      { name: 'debug_discover' },
      { name: 'debug_launch' },
      { name: 'kb_search' },
    ]);
    expect(text).toContain('tool_search');
    expect(text).toContain('debug_discover');
    expect(text).toContain('debug_launch');
    expect(text).not.toContain('kb_search');
  });
});

describe('dynamicToolsSignature', () => {
  it('is stable regardless of tool order', () => {
    const a = dynamicToolsSignature([{ name: 'debug_launch' }, { name: 'debug_discover' }]);
    const b = dynamicToolsSignature([{ name: 'debug_discover' }, { name: 'debug_launch' }]);
    expect(a).toBe(b);
    expect(a).toBe('debug_discover|debug_launch');
  });
});

describe('codexModelsFromCatalog', () => {
  it('returns visible Codex catalog models sorted by priority', () => {
    expect(codexModelsFromCatalog({
      models: [
        { slug: 'hidden', display_name: 'Hidden', visibility: 'hidden', priority: 1 },
        { slug: 'gpt-5.5', display_name: 'GPT-5.5', visibility: 'list', priority: 2 },
        {
          slug: 'gpt-5.6-sol',
          display_name: 'GPT-5.6-Sol',
          visibility: 'list',
          priority: 1,
          default_reasoning_level: 'low',
          supported_reasoning_levels: [{ effort: 'low' }, { effort: 'xhigh' }],
          service_tiers: [{ id: 'priority', name: 'Fast' }],
          additional_speed_tiers: ['fast'],
        },
      ],
    })).toEqual([
      {
        id: 'gpt-5.6-sol',
        name: 'GPT-5.6-Sol',
        defaultReasoning: 'low',
        supportedReasoning: ['low', 'xhigh'],
        serviceTiers: [{ id: 'priority', name: 'Fast' }],
      },
      { id: 'gpt-5.5', name: 'GPT-5.5', defaultReasoning: '', supportedReasoning: [], serviceTiers: [] },
    ]);
  });
});

describe('Codex stderr authentication links', () => {
  it('suppresses internal model catalog URLs and repeated OAuth links', () => {
    const emit = vi.fn();
    const manager = new CodexManager({ emit });
    manager.sessions.set('project', { headless: false });

    expect(manager._forwardAuthStderr(
      'https://chatgpt.com/backend-api/codex/models?client_version=0.146.1',
      10_000,
    )).toBe(false);
    expect(manager._forwardAuthStderr(
      'Authenticate MCP: https://linear.app/oauth/authorize?client_id=deck',
      10_000,
    )).toBe(true);
    expect(manager._forwardAuthStderr(
      'Authenticate MCP: https://linear.app/oauth/authorize?client_id=deck',
      20_000,
    )).toBe(false);
    expect(emit).toHaveBeenCalledTimes(1);
  });
});

describe('CodexManager preferences', () => {
  it('updates every running Codex session for subsequent turns', () => {
    const manager = new CodexManager({ emit: () => {} });
    manager.sessions.set('one', { model: 'old', effort: 'low', serviceTier: '' });
    manager.sessions.set('two', { model: 'old', effort: 'medium', serviceTier: '' });

    manager.applyPreferences({
      codexModel: 'gpt-5.6-sol',
      codexEffort: 'xhigh',
      codexServiceTier: 'priority',
    });

    expect([...manager.sessions.values()]).toEqual([
      { model: 'gpt-5.6-sol', effort: 'xhigh', serviceTier: 'priority' },
      { model: 'gpt-5.6-sol', effort: 'xhigh', serviceTier: 'priority' },
    ]);
  });

  it('steers the active turn when an immediate message is sent', async () => {
    const emit = vi.fn();
    const manager = new CodexManager({ emit });
    manager.sessions.set('project', { threadId: 'thread-1', model: 'gpt-5.6', activeTurnId: null });
    manager.threadToProject.set('thread-1', 'project');
    manager._request = vi.fn().mockResolvedValue({});

    manager._onNotification({ method: 'turn/started', params: { threadId: 'thread-1', turn: { id: 'turn-1' } } });
    await manager.steer('project', 'change direction');

    expect(manager._request).toHaveBeenCalledWith('turn/steer', {
      threadId: 'thread-1',
      expectedTurnId: 'turn-1',
      input: [{ type: 'text', text: 'change direction', text_elements: [] }],
    });

    manager._onNotification({ method: 'turn/completed', params: { threadId: 'thread-1', turn: { id: 'turn-1' } } });
    expect(manager.sessions.get('project').activeTurnId).toBeNull();
  });

  it('tracks the accepted turn before send resolves', async () => {
    const manager = new CodexManager({ emit: vi.fn() });
    manager.sessions.set('project', { threadId: 'thread-1', model: 'gpt-5.6', activeTurnId: null });
    manager._request = vi.fn().mockResolvedValue({ turn: { id: 'turn-from-start' } });

    await manager.send('project', 'start work');

    expect(manager.sessions.get('project').activeTurnId).toBe('turn-from-start');
  });

  it('interrupts the current turn and waits for its actual completion event', async () => {
    const emit = vi.fn();
    const manager = new CodexManager({ emit });
    manager.sessions.set('project', { threadId: 'thread-1', activeTurnId: 'turn-1' });
    manager.threadToProject.set('thread-1', 'project');
    manager._request = vi.fn().mockResolvedValue({});

    await manager.interrupt('project');

    expect(manager._request).toHaveBeenCalledExactlyOnceWith('turn/interrupt', { threadId: 'thread-1', turnId: 'turn-1' });
    expect(emit).not.toHaveBeenCalled();
    manager._onNotification({
      method: 'turn/completed',
      params: { threadId: 'thread-1', turn: { id: 'turn-1', status: 'interrupted' } },
    });
    expect(emit).toHaveBeenCalledExactlyOnceWith('project', { type: 'result', subtype: 'interrupted' });
  });

  it('clears the remote busy state when there is no session to stop', async () => {
    const emit = vi.fn();
    const manager = new CodexManager({ emit });
    manager._request = vi.fn();

    await manager.interrupt('project');

    expect(manager._request).not.toHaveBeenCalled();
    expect(emit).toHaveBeenCalledExactlyOnceWith('project', { type: 'deck:closed' });
  });

  it('runs an isolated automatic conflict-resolution turn and removes it afterward', async () => {
    const emit = vi.fn();
    const manager = new CodexManager({ emit });
    manager._ensureReady = async () => {};
    manager._request = vi.fn(async (method, params) => {
      if (method === 'thread/start') return { thread: { id: 'conflict-thread' }, model: 'gpt-test' };
      if (method === 'turn/start') {
        queueMicrotask(() => {
          manager._onNotification({
            method: 'item/completed',
            params: { threadId: 'conflict-thread', item: { type: 'agentMessage', text: '{"ok":true}' } },
          });
          manager._onNotification({
            method: 'turn/completed',
            params: { threadId: 'conflict-thread', turn: { id: 'turn-1', status: 'completed' } },
          });
        });
        return { turn: { id: 'turn-1' } };
      }
      return {};
    });

    await expect(manager.runOneShot(
      { id: 'project', dir: '/repo', codexModel: 'gpt-test', codexEffort: 'high' },
      { prompt: 'Resolve conflicts' },
    )).resolves.toMatchObject({ id: 'turn-1', status: 'completed', output: '{"ok":true}' });

    expect(manager.sessions.size).toBe(0);
    expect(manager.threadToProject.size).toBe(0);
    expect(emit).not.toHaveBeenCalled();
    expect(manager._request).toHaveBeenCalledWith('thread/start', expect.objectContaining({
      cwd: '/repo', approvalPolicy: 'untrusted', model: 'gpt-test',
    }));
  });
});

describe('conflictApprovalBehavior', () => {
  it('allows file edits and read-only inspection commands but denies git mutations', () => {
    expect(conflictApprovalBehavior('item/fileChange/requestApproval')).toBe('allow');
    expect(conflictApprovalBehavior('item/commandExecution/requestApproval', { command: 'git diff -- src/a.js' })).toBe('allow');
    expect(conflictApprovalBehavior('item/commandExecution/requestApproval', { command: 'git rebase --continue' })).toBe('deny');
    expect(conflictApprovalBehavior('item/commandExecution/requestApproval', { command: 'cat a.js > b.js' })).toBe('deny');
  });
});

describe('taskMetadataApprovalBehavior', () => {
  it('allows task reads and rejects file or tracker mutations', () => {
    expect(taskMetadataApprovalBehavior('item/commandExecution/requestApproval', { command: 'linear issue view AIR-42' })).toBe('allow');
    expect(taskMetadataApprovalBehavior('item/commandExecution/requestApproval', { command: 'linear issue update AIR-42' })).toBe('deny');
    expect(taskMetadataApprovalBehavior('item/fileChange/requestApproval')).toBe('deny');
  });
});

describe('semanticReviewApprovalBehavior', () => {
  it('allows diff inspection and rejects mutations', () => {
    expect(semanticReviewApprovalBehavior('item/commandExecution/requestApproval', { command: ['zsh', '-lc', 'git diff HEAD'] })).toBe('allow');
    expect(semanticReviewApprovalBehavior('item/commandExecution/requestApproval', { command: 'git reset --hard' })).toBe('deny');
    expect(semanticReviewApprovalBehavior('item/fileChange/requestApproval')).toBe('deny');
  });
});

describe('CodexManager status', () => {
  it('reads account limits without starting a model turn', async () => {
    const manager = new CodexManager({ emit: () => {} });
    manager.sessions.set('one', {
      threadId: 'thread-1', model: 'gpt-5.6', contextWindow: 258_400,
      tokenUsage: { last: { totalTokens: 12_000 }, modelContextWindow: 258_400 },
    });
    manager._ensureReady = async () => {};
    manager._request = async (method, params) => {
      expect(method).toBe('account/rateLimits/read');
      expect(params).toEqual({});
      return { rateLimits: { planType: 'pro' } };
    };

    await expect(manager.status('one')).resolves.toEqual({
      threadId: 'thread-1',
      model: 'gpt-5.6',
      contextWindow: 258_400,
      tokenUsage: { last: { totalTokens: 12_000 }, modelContextWindow: 258_400 },
      rateLimits: { rateLimits: { planType: 'pro' } },
    });
  });

  it('reads and caches account limits without a running Codex session', async () => {
    const manager = new CodexManager({ emit: () => {} });
    manager._ensureReady = vi.fn().mockResolvedValue(undefined);
    manager._request = vi.fn().mockResolvedValue({
      rateLimits: { limitId: 'codex', primary: { usedPercent: 12 } },
    });

    await expect(manager.rateLimits({ now: () => 1_000 })).resolves.toMatchObject({
      rateLimits: { limitId: 'codex' },
    });
    await manager.rateLimits({ now: () => 30_000 });
    await manager.rateLimits({ force: true, now: () => 30_500 });
    await manager.rateLimits({ force: true, now: () => 31_000 });

    expect(manager._ensureReady).toHaveBeenCalledTimes(2);
    expect(manager._request).toHaveBeenCalledTimes(2);
    expect(manager._request).toHaveBeenCalledWith('account/rateLimits/read', {});
  });
});
