import { describe, it, expect } from 'vitest';
import { contextWindowFor, effectiveCtxWindow } from './context.js';

describe('contextWindowFor', () => {
  it('maps known model families to their window', () => {
    expect(contextWindowFor('claude-opus-4-8')).toBe(200_000);
    expect(contextWindowFor('claude-sonnet-4-5')).toBe(200_000);
    expect(contextWindowFor('gpt-4o')).toBe(128_000);
    expect(contextWindowFor('gemini-1.5-pro')).toBe(1_000_000);
  });

  it('does not guess Codex windows without app-server metadata', () => {
    expect(contextWindowFor('gpt-5-codex')).toBe(0);
    expect(contextWindowFor('gpt-5-codex', { modelContextWindow: 258_400 })).toBe(258_400);
  });

  it('detects 1M beta marker in the model string', () => {
    expect(contextWindowFor('claude-opus-4-8[1m]')).toBe(1_000_000);
    expect(contextWindowFor('claude-sonnet-4-5-1m')).toBe(1_000_000);
  });

  it('prefers an explicit window value from the SDK event', () => {
    expect(contextWindowFor('whatever', { context_window: 500_000 })).toBe(500_000);
    expect(contextWindowFor('whatever', { modelContextWindow: 333_000 })).toBe(333_000);
  });

  it('ignores bogus tiny SDK values and falls back', () => {
    expect(contextWindowFor('gpt-4o', { context_window: 10 })).toBe(128_000);
  });

  it('defaults to 200k for unknown models', () => {
    expect(contextWindowFor('totally-unknown-model')).toBe(200_000);
    expect(contextWindowFor('')).toBe(200_000);
  });
});

describe('effectiveCtxWindow', () => {
  it('returns the configured window when usage is within it', () => {
    expect(effectiveCtxWindow({ ctxWindow: 200_000, ctxTokens: 50_000 })).toBe(200_000);
  });

  it('does not infer a larger window from high measured usage', () => {
    expect(effectiveCtxWindow({ ctxWindow: 200_000, ctxTokens: 250_000 })).toBe(200_000);
    expect(effectiveCtxWindow({ ctxWindow: 200_000, ctxTokens: 1_500_000 })).toBe(200_000);
  });

  it('returns 0 when the window is unknown', () => {
    expect(effectiveCtxWindow(null)).toBe(0);
    expect(effectiveCtxWindow({})).toBe(0);
  });
});
