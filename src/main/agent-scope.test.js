import { describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import { agentScopeArgs, agentScopeOption, systemdRunPath } from './agent-scope.js';

const linux = { platform: 'linux', env: { XDG_RUNTIME_DIR: '/run/user/1000' }, exists: (p) => p === '/usr/bin/systemd-run' };

describe('agent scope', () => {
  it('builds a capped user scope that keeps running after an OOM kill inside it', () => {
    expect(agentScopeArgs('/bin/claude', ['--a', 'b'], { memoryMax: '8G' })).toEqual([
      '--user', '--scope', '--quiet', '--collect',
      '-p', 'MemoryMax=8G', '-p', 'MemorySwapMax=0', '-p', 'OOMPolicy=continue',
      '--', '/bin/claude', '--a', 'b',
    ]);
  });

  it('uses systemd-run only on Linux with a user runtime dir and no opt-out', () => {
    expect(systemdRunPath(linux)).toBe('/usr/bin/systemd-run');
    expect(systemdRunPath({ ...linux, platform: 'darwin' })).toBe('');
    expect(systemdRunPath({ ...linux, env: {} })).toBe('');
    expect(systemdRunPath({ ...linux, env: { ...linux.env, DECK_AGENT_SCOPE: '0' } })).toBe('');
    expect(systemdRunPath({ ...linux, exists: () => false })).toBe('');
    expect(agentScopeOption({ ...linux, platform: 'darwin' })).toEqual({});
  });

  it('spawns the agent through systemd-run and forwards stderr', () => {
    const child = new EventEmitter();
    child.stderr = new EventEmitter();
    const spawn = vi.fn(() => child);
    const lines = [];
    const { spawnClaudeCodeProcess } = agentScopeOption({ ...linux, spawn, memoryMax: '24G', onStderr: (t) => lines.push(t) });
    const signal = new AbortController().signal;
    const result = spawnClaudeCodeProcess({ command: '/bin/claude', args: ['-p'], cwd: '/proj', env: { A: '1' }, signal });

    expect(result).toBe(child);
    expect(spawn).toHaveBeenCalledWith('/usr/bin/systemd-run', agentScopeArgs('/bin/claude', ['-p'], { memoryMax: '24G' }), {
      cwd: '/proj', env: { A: '1' }, signal, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
    });
    child.stderr.emit('data', Buffer.from('oauth link'));
    expect(lines).toEqual(['oauth link']);
  });
});
