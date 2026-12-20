// Runs each Claude Code agent process in its own systemd user scope with a memory cap.
// Without this, a runaway command an agent starts (e.g. a leaking `bun test` that grew to 57-60 GB)
// lives in Helmdeck's own cgroup: the kernel OOM killer kills it and systemd then stops the whole
// Helmdeck scope (OOMPolicy=stop). In a separate scope the cap is hit first, only the runaway process
// is killed (OOMPolicy=continue), and Helmdeck plus the agent session stay alive.
import { spawn as nodeSpawn } from 'node:child_process';
import { existsSync } from 'node:fs';

export const AGENT_MEMORY_MAX = '24G';
const SYSTEMD_RUN_PATHS = ['/usr/bin/systemd-run', '/bin/systemd-run'];

export function agentScopeArgs(command, args = [], { memoryMax = AGENT_MEMORY_MAX } = {}) {
  return [
    '--user', '--scope', '--quiet', '--collect',
    '-p', `MemoryMax=${memoryMax}`, '-p', 'MemorySwapMax=0', '-p', 'OOMPolicy=continue',
    '--', command, ...args,
  ];
}

export function systemdRunPath({ platform = process.platform, env = process.env, exists = existsSync } = {}) {
  if (platform !== 'linux' || env.DECK_AGENT_SCOPE === '0' || !env.XDG_RUNTIME_DIR) return '';
  return SYSTEMD_RUN_PATHS.find((path) => exists(path)) || '';
}

// Agent SDK option: { spawnClaudeCodeProcess } on Linux with a user systemd, else {} (default spawn).
// `onStderr` replaces the SDK `stderr` option, which only applies to the SDK's own spawn.
export function agentScopeOption({ onStderr, memoryMax = process.env.DECK_AGENT_MEMORY_MAX || AGENT_MEMORY_MAX, spawn = nodeSpawn, ...detect } = {}) {
  const systemdRun = systemdRunPath(detect);
  if (!systemdRun) return {};
  return {
    spawnClaudeCodeProcess: ({ command, args, cwd, env, signal }) => {
      const child = spawn(systemdRun, agentScopeArgs(command, args, { memoryMax }), {
        cwd, env, signal, stdio: ['pipe', 'pipe', onStderr ? 'pipe' : 'ignore'], windowsHide: true,
      });
      if (onStderr) child.stderr?.on('data', (data) => onStderr(data.toString()));
      return child;
    },
  };
}
