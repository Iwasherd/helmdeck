import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import { createIntegrations } from './integrations.js';

const fail = (props) => Object.assign(new Error('Command failed'), props);

function fakeLogin() {
  const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough() });
  child.kill = vi.fn(() => child.emit('close', null));
  return child;
}

function setup({ outputs = {}, ...options } = {}) {
  const deps = {
    findBinary: async (bin) => `/bin/${bin}`,
    run: vi.fn(async (path, args) => {
      const value = outputs[`${path.slice(5)} ${args.join(' ')}`];
      if (value instanceof Error) throw value;
      return value ?? '';
    }),
    claudeUsage: async () => ({ error: null }),
    codexRateLimits: async () => ({ rateLimits: { planType: 'plus' } }),
    readGrokAccount: async () => ({ signedIn: true, plan: 'SuperGrok' }),
    openUrl: vi.fn(), onLoginUrl: vi.fn(), onSignedIn: vi.fn(),
    ...options,
  };
  return { deps, integrations: createIntegrations(deps) };
}

const signedInOutputs = {
  'claude auth status': JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', subscriptionType: 'max' }),
  'codex login status': 'Logged in using ChatGPT',
  'agy login --status': 'signed in',
};

describe('subscription integrations', () => {
  it('marks every accepted subscription as active', async () => {
    const { integrations } = setup({ outputs: signedInOutputs });
    expect((await integrations.statuses()).map((s) => [s.engine, s.state, s.plan])).toEqual([
      ['claude', 'active', 'max'], ['codex', 'active', 'plus'], ['grok', 'active', 'SuperGrok'], ['google', 'active', ''],
    ]);
  });

  it('recognizes signed-out CLIs', async () => {
    const { integrations } = setup({
      outputs: {
        'claude auth status': fail({ stdout: '{"loggedIn":false,"authMethod":"none"}' }),
        'codex login status': fail({ stderr: 'Not logged in' }),
        'agy login --status': fail({ stderr: "Error: not signed in; run 'agy login' to sign in" }),
      },
      readGrokAccount: async () => ({ signedIn: false }),
    });
    expect((await integrations.statuses()).map((s) => s.state)).toEqual(Array(4).fill('signed-out'));
  });

  it('does not call a refused subscription or an API key valid', async () => {
    const { integrations } = setup({
      outputs: { ...signedInOutputs, 'codex login status': 'Logged in using an API key', 'agy usage --json': fail({}) },
      readGrokAccount: async () => ({ signedIn: true, plan: '' }),
      claudeUsage: async () => { throw Object.assign(new Error('Claude usage request failed (401)'), { status: 401 }); },
    });
    const states = Object.fromEntries((await integrations.statuses()).map((s) => [s.engine, s]));
    expect(states.claude).toMatchObject({ state: 'attention', detail: expect.stringContaining('401') });
    expect(states.codex.state).toBe('attention');
    expect(states.grok.state).toBe('attention');
    expect(states.google.state).toBe('attention');
  });

  it('treats a rate-limited Claude check as an accepted sign-in', async () => {
    const { integrations } = setup({
      outputs: signedInOutputs,
      claudeUsage: async () => { throw Object.assign(new Error('limited'), { status: 429 }); },
    });
    expect((await integrations.status('claude')).state).toBe('active');
  });

  it('reports a missing CLI without running it', async () => {
    const { integrations, deps } = setup({ findBinary: async () => '' });
    expect((await integrations.status('grok')).state).toBe('not-installed');
    expect(deps.run).not.toHaveBeenCalled();
  });

  it('opens the browser for Grok once and waits for the sign-in', async () => {
    const child = fakeLogin();
    const { integrations, deps } = setup({ spawn: () => child });
    const login = integrations.login('grok');
    await vi.waitFor(() => expect(child.listenerCount('close')).toBe(1));
    child.stdout.write('Open this URL to sign in:\n  https://auth.x.ai/oauth2/auth');
    child.stdout.write('orize?a=1\n');
    await vi.waitFor(() => expect(deps.openUrl).toHaveBeenCalledWith('https://auth.x.ai/oauth2/authorize?a=1'));
    child.stdout.write('https://auth.x.ai/other\n');
    child.emit('close', 0);
    expect(await login).toEqual({ ok: true });
    expect(deps.openUrl).toHaveBeenCalledTimes(1);
    expect(deps.onSignedIn).toHaveBeenCalledWith('grok');
  });

  it('leaves the browser to the other CLIs and replaces a forgotten sign-in', async () => {
    const children = [fakeLogin(), fakeLogin()];
    const spawned = [...children];
    const { integrations, deps } = setup({ spawn: () => spawned.shift() });
    const first = integrations.login('google');
    await vi.waitFor(() => expect(children[0].listenerCount('close')).toBe(1));
    children[0].stdout.write('visit:\n https://accounts.google.com/x \n');
    await vi.waitFor(() => expect(deps.onLoginUrl).toHaveBeenCalledWith('google', 'https://accounts.google.com/x'));
    expect(deps.openUrl).not.toHaveBeenCalled();
    const second = integrations.login('google');
    expect(await first).toEqual({ ok: false, replaced: true });
    children[1].emit('close', 1);
    expect(await second).toMatchObject({ ok: false, error: expect.stringContaining('exit code 1') });
    expect(deps.onSignedIn).not.toHaveBeenCalled();
  });
});
