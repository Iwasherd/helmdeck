import { accessSync, constants } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';

const require = createRequire(import.meta.url);

function defaultIsExecutable(file) {
  if (!file) return false;
  try {
    accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function resolveClaudeExecutable({
  env = process.env,
  platform = process.platform,
  arch = process.arch,
  home = homedir(),
  packageResolve = (specifier) => require.resolve(specifier),
  isExecutable = defaultIsExecutable,
} = {}) {
  const configured = env.DECK_CLAUDE_CODE_EXECUTABLE || env.CLAUDE_CODE_EXECUTABLE;
  if (isExecutable(configured)) return configured;

  const binary = platform === 'win32' ? 'claude.exe' : 'claude';
  const pathCandidates = String(env.PATH || '')
    .split(delimiter)
    .filter(Boolean)
    .map((dir) => join(dir, binary));
  const homeCandidates = platform === 'win32'
    ? []
    : [join(home, '.local', 'bin', 'claude'), join(home, '.claude', 'local', 'claude')];
  const installed = [...pathCandidates, ...homeCandidates].find(isExecutable);
  if (installed) return installed;

  try {
    const packaged = packageResolve(`@anthropic-ai/claude-agent-sdk-${platform}-${arch}/${binary}`);
    if (isExecutable(packaged)) return packaged;
  } catch {
    // Optional native package can be absent when npm ran under Rosetta.
  }
  return '';
}

export function claudeExecutableOption(options) {
  const executable = resolveClaudeExecutable(options);
  return executable ? { pathToClaudeCodeExecutable: executable } : {};
}
