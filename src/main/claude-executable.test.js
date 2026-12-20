import { describe, expect, it } from 'vitest';
import { claudeExecutableOption, resolveClaudeExecutable } from './claude-executable.js';

describe('Claude executable resolution', () => {
  it('prefers an explicitly configured executable', () => {
    expect(resolveClaudeExecutable({
      env: { DECK_CLAUDE_CODE_EXECUTABLE: '/custom/claude', PATH: '/bin' },
      isExecutable: (file) => file === '/custom/claude',
      packageResolve: () => '/package/claude',
    })).toBe('/custom/claude');
  });

  it('prefers an installed Claude executable over the bundled native package', () => {
    expect(resolveClaudeExecutable({
      env: { PATH: '/usr/local/bin:/usr/bin' },
      platform: 'linux',
      arch: 'x64',
      packageResolve: () => '/package/claude',
      isExecutable: (file) => file === '/usr/local/bin/claude' || file === '/package/claude',
    })).toBe('/usr/local/bin/claude');
  });

  it('uses the native package when no installed executable is available', () => {
    let requested = '';
    expect(resolveClaudeExecutable({
      env: { PATH: '' },
      platform: 'darwin',
      arch: 'arm64',
      packageResolve: (specifier) => {
        requested = specifier;
        return '/package/arm64/claude';
      },
      isExecutable: (file) => file === '/package/arm64/claude',
    })).toBe('/package/arm64/claude');
    expect(requested).toBe('@anthropic-ai/claude-agent-sdk-darwin-arm64/claude');
  });

  it('finds the user Claude installation even when it is absent from PATH', () => {
    expect(claudeExecutableOption({
      env: { PATH: '' },
      platform: 'darwin',
      arch: 'arm64',
      home: '/Users/test',
      packageResolve: () => { throw new Error('missing optional package'); },
      isExecutable: (file) => file === '/Users/test/.local/bin/claude',
    })).toEqual({ pathToClaudeCodeExecutable: '/Users/test/.local/bin/claude' });
  });
});
