import { describe, it, expect } from 'vitest';
import { engineLabel, projectEngine } from './engines.js';

describe('engine metadata', () => {
  it('labels known engines and falls back to Claude for display-only unknowns', () => {
    expect(engineLabel('codex')).toBe('Codex');
    expect(engineLabel('claude')).toBe('Claude');
    expect(engineLabel('unknown')).toBe('Claude');
  });

  it('defaults legacy projects without an engine to Codex', () => {
    expect(projectEngine({})).toBe('codex');
    expect(projectEngine(null)).toBe('codex');
    expect(projectEngine({ engine: 'codex' })).toBe('codex');
    expect(projectEngine({ engine: 'claude' })).toBe('claude');
  });
});
