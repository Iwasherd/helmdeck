import { execFile } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);

export const AGENT_RUNTIMES = {
  codex: {
    label: 'Codex',
    bin: 'codex',
    versionArgs: ['--version'],
    updateArgs: ['update'],
    npmPackage: '@openai/codex',
  },
  claude: {
    label: 'Claude Code',
    bin: 'claude',
    versionArgs: ['--version'],
    updateArgs: ['update'],
    npmPackage: '@anthropic-ai/claude-code',
  },
  grok: {
    label: 'Grok Build',
    bin: 'grok',
    versionArgs: ['--version'],
    updateArgs: ['update'],
    // The classic build signs in at auth.x.ai, where the SuperGrok plan lives. The newer
    // "unified" build signs in with a Cursor account instead.
    installUrl: 'https://x.ai/cli/install.sh',
    latestArgs: ['update', '--check', '--json'], // {"latestVersion": "1.0.116", …}
  },
  google: {
    label: 'Google Antigravity',
    bin: 'agy',
    versionArgs: ['--version'],
    updateArgs: ['update'],
    installUrl: 'https://antigravity.google/cli/install.sh',
  },
};

export function agentEnv() {
  const home = homedir();
  const extra = [
    join(home, '.local', 'bin'),
    join(home, '.grok', 'bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
  ];
  return {
    ...process.env,
    PATH: [...extra, process.env.PATH || ''].filter(Boolean).join(':'),
  };
}

function nvmCandidates(name) {
  const base = join(homedir(), '.nvm', 'versions', 'node');
  try {
    return readdirSync(base)
      .sort()
      .reverse()
      .map((version) => join(base, version, 'bin', name));
  } catch {
    return [];
  }
}

export async function which(name) {
  try {
    const { stdout } = await exec('which', [name], { env: agentEnv(), maxBuffer: 64_000 });
    const path = stdout.trim().split('\n')[0];
    if (path) return path;
  } catch {
    // fall through to common install locations
  }
  const candidates = [
    join(homedir(), '.local', 'bin', name),
    ...nvmCandidates(name),
    `/opt/homebrew/bin/${name}`,
    `/usr/local/bin/${name}`,
    `/usr/bin/${name}`,
  ];
  return candidates.find((path) => existsSync(path)) || '';
}

export function parseVersion(text) {
  return String(text || '').match(/\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?/)?.[0] || '';
}

export async function run(path, args, opts = {}) {
  const { stdout, stderr } = await exec(path, args, {
    env: opts.env || agentEnv(),
    maxBuffer: opts.maxBuffer || 2_000_000,
    timeout: opts.timeout || 120_000,
  });
  return `${stdout || ''}${stderr || ''}`.trim();
}

async function latestVersion(pkg) {
  if (!pkg) return '';
  try {
    return parseVersion(await run('npm', ['view', pkg, 'version'], { timeout: 30_000, maxBuffer: 256_000 }));
  } catch {
    return '';
  }
}

async function latestFromCli(path, args) {
  try { return JSON.parse(await run(path, args, { timeout: 30_000 })).latestVersion || ''; }
  catch { return ''; }
}

export async function agentRuntimeStatus(kind) {
  const cfg = AGENT_RUNTIMES[kind];
  if (!cfg) throw new Error(`Unknown agent runtime: ${kind}`);
  const path = await which(cfg.bin);
  let rawVersion = '';
  let current = '';
  let error = '';
  if (path) {
    try {
      rawVersion = await run(path, cfg.versionArgs, { timeout: 30_000, maxBuffer: 256_000 });
      current = parseVersion(rawVersion);
    } catch (err) {
      error = err?.message || String(err);
    }
  } else {
    error = `${cfg.bin} not found`;
  }
  return {
    kind,
    label: cfg.label,
    bin: cfg.bin,
    path,
    current,
    latest: path && cfg.latestArgs ? await latestFromCli(path, cfg.latestArgs) : await latestVersion(cfg.npmPackage),
    rawVersion,
    installable: !!cfg.installUrl,
    error,
  };
}

export async function agentRuntimesStatus() {
  const entries = await Promise.all(Object.keys(AGENT_RUNTIMES).map(async (kind) => [kind, await agentRuntimeStatus(kind)]));
  return Object.fromEntries(entries);
}

export async function updateAgentRuntime(kind) {
  const cfg = AGENT_RUNTIMES[kind];
  if (!cfg) throw new Error(`Unknown agent runtime: ${kind}`);
  const before = await agentRuntimeStatus(kind);
  if (!before.path) return { ok: false, before, after: before, out: before.error, error: before.error };
  try {
    const out = await run(before.path, cfg.updateArgs, { timeout: 10 * 60_000, maxBuffer: 8_000_000 });
    const after = await agentRuntimeStatus(kind);
    return { ok: true, before, after, out };
  } catch (err) {
    const out = `${err?.stdout || ''}${err?.stderr || ''}${err?.message ? `\n${err.message}` : ''}`.trim();
    const after = await agentRuntimeStatus(kind);
    return { ok: false, before, after, out, error: err?.message || String(err) };
  }
}

// Run the vendor's official installer.
export async function installAgentRuntime(kind) {
  const url = AGENT_RUNTIMES[kind]?.installUrl;
  if (!url) throw new Error(`Helmdeck cannot install ${kind}`);
  await run('bash', ['-c', 'set -o pipefail; curl -fsSL "$1" | bash', 'install', url], { timeout: 10 * 60_000, maxBuffer: 8_000_000 });
  return agentRuntimeStatus(kind);
}
