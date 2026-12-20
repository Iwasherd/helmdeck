import { describe, it, expect } from 'vitest';
import { shortModelName } from './model-name.js';

describe('shortModelName', () => {
  it('maps raw ids to friendly families', () => {
    expect(shortModelName('claude-opus-4-8[1m]')).toBe('Opus');
    expect(shortModelName('claude-sonnet-4-6-20251101')).toBe('Sonnet');
    expect(shortModelName('claude-haiku-4-5-20251213')).toBe('Haiku');
  });
  it('is case-insensitive', () => {
    expect(shortModelName('CLAUDE-SONNET')).toBe('Sonnet');
  });
  it('returns empty string for falsy input', () => {
    expect(shortModelName('')).toBe('');
    expect(shortModelName(undefined)).toBe('');
    expect(shortModelName(null)).toBe('');
  });
  it('passes through unknown ids unchanged', () => {
    expect(shortModelName('gpt-5-codex')).toBe('gpt-5-codex');
  });
});
