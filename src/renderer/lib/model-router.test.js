import { describe, it, expect } from 'vitest';
import { classifyModel } from './model-router.js';

describe('classifyModel', () => {
  it('routes trivial replies to haiku', () => {
    for (const t of ['ok', 'да', 'continue', 'продолжай', 'thanks', 'yes please', 'go', 'next', '👍']) {
      expect(classifyModel(t)).toBe('haiku');
    }
  });

  it('routes short non-code asks to haiku', () => {
    expect(classifyModel('rename foo to bar')).toBe('haiku');
    expect(classifyModel('fix the typo in readme')).toBe('haiku');
  });

  it('routes hard/architectural/long asks to opus', () => {
    expect(classifyModel('refactor the auth module across the project')).toBe('opus');
    expect(classifyModel('why does this race condition happen?')).toBe('opus');
    expect(classifyModel('design the architecture for the new sync engine')).toBe('opus');
    expect(classifyModel('спроектируй архитектуру кеша')).toBe('opus');
    expect(classifyModel('x'.repeat(1600))).toBe('opus');
  });

  it('routes ordinary coding work to sonnet', () => {
    expect(classifyModel('add a /health endpoint that returns 200')).toBe('sonnet');
    expect(classifyModel('write a function that parses the diff and returns hunks')).toBe('sonnet');
  });

  it('defaults empty to sonnet', () => {
    expect(classifyModel('')).toBe('sonnet');
    expect(classifyModel(null)).toBe('sonnet');
  });

  it('a longer simple-keyword ask with hard signal still goes opus', () => {
    expect(classifyModel('refactor and optimize the formatter for performance across the repo')).toBe('opus');
  });
});
