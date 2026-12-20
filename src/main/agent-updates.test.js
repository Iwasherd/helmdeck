import { describe, expect, it } from 'vitest';
import { parseVersion } from './agent-updates.js';

describe('agent runtime updates', () => {
  it('parses CLI version strings', () => {
    expect(parseVersion('codex-cli 0.142.4')).toBe('0.142.4');
    expect(parseVersion('2.1.204 (Claude Code)')).toBe('2.1.204');
    expect(parseVersion('')).toBe('');
  });
});
