import { describe, it, expect } from 'vitest';
import { needsAuthCount } from './mcp.js';

describe('mcp logic', () => {
  it('needsAuthCount counts only needs-auth servers', () => {
    expect(needsAuthCount([])).toBe(0);
    expect(needsAuthCount([
      { status: 'connected' },
      { status: 'needs-auth' },
      { status: 'needs-auth' },
      { status: 'failed' },
    ])).toBe(2);
  });
});
