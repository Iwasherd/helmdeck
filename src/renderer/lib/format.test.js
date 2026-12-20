import { describe, it, expect } from 'vitest';
import { fmtTok, estTokens } from './format.js';

describe('fmtTok', () => {
  it('formats sub-1000 as-is', () => {
    expect(fmtTok(0)).toBe('0');
    expect(fmtTok(500)).toBe('500');
    expect(fmtTok(999)).toBe('999');
  });
  it('formats thousands with one decimal below 100k', () => {
    expect(fmtTok(1500)).toBe('1.5k');
    expect(fmtTok(12_300)).toBe('12.3k');
  });
  it('drops decimals at/above 100k', () => {
    expect(fmtTok(150_000)).toBe('150k');
    expect(fmtTok(1_000_000)).toBe('1000k');
  });
});

describe('estTokens', () => {
  it('~4 chars per token', () => {
    expect(estTokens(400)).toBe(100);
    expect(estTokens(0)).toBe(0);
    expect(estTokens(null)).toBe(0);
  });
});
