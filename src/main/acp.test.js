import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import { DECK_TASK_BOARD_PROMPT } from './questionnaire.js';
import { AcpManager, createGrokLimits, grokAccount, subscriptionEnv } from './acp.js';

const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

// An in-process ACP agent: `handlers[method](params, agent)` returns the result or throws.
function fakeAgent(handlers = {}) {
  const agent = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), received: [], replies: [],
  });
  const write = (message) => agent.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  agent.kill = vi.fn(() => agent.emit('exit', null));
  agent.update = (update) => write({ method: 'session/update', params: { sessionId: 's1', update } });
  agent.ask = (params) => write({ id: 'ask', method: 'session/request_permission', params });
  agent.call = (method) => write({ id: 'call', method, params: {} });
  const all = {
    initialize: () => ({ protocolVersion: 1, authMethods: [] }),
    'session/new': () => ({
      sessionId: 's1',
      models: { currentModelId: 'm1', availableModels: [{ modelId: 'm1', name: 'One' }, { modelId: 'm2', name: 'Two' }] },
    }),
    'session/resume': () => ({}),
    'session/set_model': () => ({}),
    'session/prompt': () => ({ stopReason: 'end_turn' }),
    ...handlers,
  };
  agent.stdin.on('data', async (data) => {
    for (const line of String(data).trim().split('\n')) {
      const message = JSON.parse(line);
      if (!message.method) { agent.replies.push(message); continue; }
      agent.received.push(message);
      if (message.id == null) { all[message.method]?.(message.params, agent); continue; }
      try { write({ id: message.id, result: await all[message.method](message.params, agent) }); }
      catch (error) { write({ id: message.id, error: { code: error.code || -1, message: error.message } }); }
    }
  });
  return agent;
}

function setup(handlers, options = {}) {
  const agent = fakeAgent(handlers);
  const events = [];
  const deps = {
    engine: 'grok',
    emit: (projectId, event) => events.push(event),
    requestPermission: vi.fn(async () => ({ behavior: 'allow' })),
    persistSession: vi.fn(),
    findBinary: async () => '/bin/grok',
    spawn: vi.fn(() => agent),
    ...options,
  };
  return { agent, events, deps, manager: new AcpManager(deps) };
}

const project = { id: 'p1', dir: '/work' };
const authError = () => { throw Object.assign(new Error('Authentication required'), { code: -32000 }); };

describe('ACP engine', () => {
  it('starts a session, streams the answer and finishes the turn', async () => {
    const { manager, events, agent, deps } = setup({
      'session/prompt': (_params, a) => {
        a.update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Hel' } });
        a.update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'lo' } });
        return { stopReason: 'end_turn' };
      },
    });
    expect(await manager.start(project, { systemPrompt: 'Be brief' })).toEqual({ resumed: false });
    await manager.send('p1', 'Hi');
    await manager.send('p1', 'Again');
    await settle();
    expect(deps.persistSession).toHaveBeenCalledWith('p1', 's1');
    expect(events[0]).toMatchObject({ type: 'system', subtype: 'init', session_id: 's1', model: 'm1', cwd: '/work' });
    expect(events.filter((e) => e.type === 'assistant').map((e) => e.message.content[0].text)).toEqual(['Hello', 'Hello']);
    // Both messages are one busy period: the chat becomes idle once.
    expect(events.filter((e) => e.type === 'result')).toEqual([{ type: 'result', subtype: 'success' }]);
    expect(events.at(-1).type).toBe('result');
    const prompts = agent.received.filter((m) => m.method === 'session/prompt').map((m) => m.params.prompt);
    expect(prompts[0]).toEqual([{ type: 'text', text: 'Hi' }]);
    expect(agent.received.find((m) => m.method === 'session/new').params._meta).toEqual({ rules: `${DECK_TASK_BOARD_PROMPT}\n\nBe brief` });
    expect(prompts[1]).toEqual([{ type: 'text', text: 'Again' }]);
    expect(await manager.listModels()).toEqual([{ id: 'm1', name: 'One' }, { id: 'm2', name: 'Two' }]);
  });

  it('sends the system prompt with the first message to agents without session rules', async () => {
    const { manager, agent } = setup({}, { engine: 'google' });
    await manager.start(project, { systemPrompt: 'Be brief' });
    await manager.send('p1', 'Hi');
    await manager.send('p1', 'Again');
    await settle();
    const prompts = agent.received.filter((m) => m.method === 'session/prompt').map((m) => m.params.prompt.map((b) => b.text));
    expect(prompts).toEqual([[`<system-instructions>\n${DECK_TASK_BOARD_PROMPT}\n\nBe brief\n</system-instructions>`, 'Hi'], ['Again']]);
  });

  it('shows the context size and hides the output of sub-agents', async () => {
    const { manager, agent, events } = setup({
      'session/new': () => ({
        sessionId: 's1',
        models: { currentModelId: 'm1', availableModels: [{ modelId: 'm1', _meta: { totalContextTokens: 500 } }] },
      }),
    });
    await manager.start(project);
    const update = { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'x' } };
    for (const params of [{ sessionId: 's1', update, _meta: { totalTokens: 9 } }, { sessionId: 'child', update, _meta: { totalTokens: 7 } }]) {
      agent.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'session/update', params })}\n`);
    }
    await settle();
    expect(events.slice(1).map((e) => e.type)).toEqual(['stream_event', 'deck:context']);
    expect(events.at(-1)).toEqual({ type: 'deck:context', used: 9, size: 500 });
  });

  it('reads the plan of the Grok account and stops the CLI', async () => {
    const agent = fakeAgent({
      initialize: () => ({ authMethods: [{ id: 'cached_token' }] }),
      authenticate: () => ({ _meta: { subscription_tier: 'SuperGrok' } }),
    });
    expect(await grokAccount('/bin/grok', { spawn: () => agent })).toEqual({ signedIn: true, plan: 'SuperGrok' });
    expect(agent.kill).toHaveBeenCalled();
    expect(await grokAccount('/bin/grok', { spawn: () => fakeAgent() })).toEqual({ signedIn: false });
    const silent = fakeAgent({ initialize: () => new Promise(() => {}) });
    await expect(grokAccount('/bin/grok', { spawn: () => silent, timeoutMs: 20 })).rejects.toThrow('in time');
  });

  it('reads the Grok limits without a model turn and keeps them for a while', async () => {
    let time = 0;
    const billing = { config: { creditUsagePercent: 4 } };
    const spawn = vi.fn(() => fakeAgent({
      initialize: () => ({ authMethods: [{ id: 'cached_token' }] }),
      authenticate: () => ({ _meta: { subscription_tier: 'SuperGrok' } }),
      '_x.ai/billing': () => billing,
    }));
    const limits = createGrokLimits({ findBinary: async () => '/bin/grok', spawn, now: () => time });
    const [first, second] = await Promise.all([limits(), limits({ force: true })]);
    expect(first).toEqual({ plan: 'SuperGrok', ...billing });
    expect(second).toBe(first);
    time = 31_000;
    await limits();
    expect(spawn).toHaveBeenCalledTimes(1);
    await limits({ force: true });
    expect(spawn).toHaveBeenCalledTimes(2);
    expect(spawn.mock.results[1].value.received.map((m) => m.method)).toEqual(['initialize', 'authenticate', '_x.ai/billing']);
  });

  it('has no Grok limits without the CLI or a sign-in and asks again after an error', async () => {
    expect(await createGrokLimits({ findBinary: async () => '' })()).toBeNull();
    const findBinary = async () => '/bin/grok';
    expect(await createGrokLimits({ findBinary, spawn: () => fakeAgent() })()).toBeNull();
    const spawn = vi.fn(() => fakeAgent({ initialize: () => { throw new Error('offline'); } }));
    const limits = createGrokLimits({ findBinary, spawn });
    await expect(limits()).rejects.toThrow('offline');
    await expect(limits()).rejects.toThrow('offline');
    expect(spawn).toHaveBeenCalledTimes(2);
  });

  it('resumes the saved session without replacing it', async () => {
    const { manager, agent } = setup();
    expect(await manager.start({ ...project, lastGrokSessionId: 'old' }, { resume: true, systemPrompt: 'x' })).toEqual({ resumed: true });
    expect(agent.received.map((m) => m.method)).toEqual(['initialize', 'session/resume']);
    const broken = setup({ 'session/resume': () => { throw new Error('gone'); } });
    await expect(broken.manager.start({ ...project, lastGrokSessionId: 'old' }, { resume: true })).rejects.toThrow('conversation was kept');
    expect(broken.deps.persistSession).not.toHaveBeenCalled();
    expect(broken.agent.kill).toHaveBeenCalled();
  });

  it('uses the cached sign-in and explains a missing one', async () => {
    const signedIn = setup({ initialize: () => ({ authMethods: [{ id: 'cached_token' }] }), authenticate: () => ({}) });
    await signedIn.manager.start(project);
    expect(signedIn.agent.received[1]).toMatchObject({ method: 'authenticate', params: { methodId: 'cached_token' } });
    const signedOut = setup({ 'session/new': authError });
    await expect(signedOut.manager.start(project)).rejects.toThrow('Grok is not signed in');
    expect(signedOut.events).toEqual([{ type: 'deck:error', error: expect.stringContaining('Integrations') }]);
    expect(signedOut.manager.has('p1')).toBe(false);
  });

  it('refuses projects behind the secure gateway before it starts the CLI', async () => {
    const { manager, deps } = setup({}, { isRestricted: () => true });
    await expect(manager.start(project)).rejects.toThrow('secure gateway');
    expect(deps.spawn).not.toHaveBeenCalled();
  });

  it('routes permission requests to the card and answers with the chosen option', async () => {
    const options = [{ optionId: 'always', kind: 'allow_always' }, { optionId: 'once', kind: 'allow_once' }, { optionId: 'no', kind: 'reject_once' }];
    const { manager, agent, events, deps } = setup();
    await manager.start(project);
    agent.ask({ options, toolCall: { toolCallId: 't1', kind: 'execute', title: 'ls', rawInput: { command: 'ls -la' } } });
    await settle();
    expect(deps.requestPermission).toHaveBeenCalledWith(expect.objectContaining({ projectId: 'p1', toolName: 'Bash', input: { command: 'ls -la' } }));
    expect(agent.replies.at(-1).result).toEqual({ outcome: { outcome: 'selected', optionId: 'once' } });
    expect(events.at(-1).message.content[0]).toMatchObject({ type: 'tool_use', id: 't1', name: 'Bash' });
    deps.requestPermission.mockResolvedValue({ behavior: 'deny' });
    agent.ask({ options, toolCall: { toolCallId: 't2', kind: 'execute', title: 'rm' } });
    await settle();
    expect(agent.replies.at(-1).result.outcome.optionId).toBe('no');
    agent.call('fs/read_text_file');
    await settle();
    expect(agent.replies.at(-1).error.code).toBe(-32601);
  });

  it('interrupts the active turn', async () => {
    let finish;
    const { manager, events } = setup({
      'session/prompt': () => new Promise((resolve) => { finish = resolve; }),
      'session/cancel': () => finish({ stopReason: 'cancelled' }),
    });
    await manager.start(project);
    await manager.send('p1', 'Work');
    await settle();
    await manager.interrupt('p1');
    await settle();
    expect(events.at(-1)).toEqual({ type: 'result', subtype: 'interrupted' });
  });

  it('reports a crash once and allows a restart', async () => {
    const { manager, agent, events } = setup({ 'session/prompt': () => new Promise(() => {}) });
    await manager.start(project);
    await manager.send('p1', 'Work');
    await manager.send('p1', 'More');
    await settle();
    agent.stderr.write('out of memory');
    await settle();
    agent.emit('exit', 1);
    await settle();
    expect(events.filter((e) => e.type.startsWith('deck:'))).toEqual([
      { type: 'deck:error', error: 'Grok: Grok stopped (exit code 1): out of memory' },
    ]);
    expect(manager.has('p1')).toBe(false);
  });

  it('stays silent after a stop, also while it starts', async () => {
    const { manager, agent, events } = setup();
    await manager.start(project);
    const before = events.length;
    manager.stop('p1');
    expect(agent.kill).toHaveBeenCalled();
    expect(events.length).toBe(before);
    const slow = setup({ initialize: () => new Promise(() => {}) });
    const starting = slow.manager.start(project);
    const failed = expect(starting).rejects.toThrow('stopped');
    await settle();
    slow.manager.stop('p1');
    await failed;
    expect(slow.manager.has('p1')).toBe(false);
  });

  it('applies a model live and returns to the default one', async () => {
    const { manager, agent } = setup();
    await manager.start(project, { model: 'm2' });
    expect(await manager.setModel('p1', '')).toBe(true);
    expect(await manager.setModel('other', 'm2')).toBe(false);
    expect(agent.received.filter((m) => m.method === 'session/set_model').map((m) => m.params.modelId)).toEqual(['m2', 'm1']);
  });

  it('never passes an API key to the CLI', () => {
    vi.stubEnv('XAI_API_KEY', 'key');
    expect(subscriptionEnv('grok')).not.toHaveProperty('XAI_API_KEY');
    vi.unstubAllEnvs();
  });
});
