import { describe, it, expect } from 'vitest';
import { poolFor, pickWord, WORD_POOLS, GENERIC_FLAVOR } from './think-words.js';

describe('poolFor', () => {
  it('combines category words with generic flavor', () => {
    const pool = poolFor('read');
    expect(pool.length).toBe(WORD_POOLS.read.length + GENERIC_FLAVOR.length);
    expect(pool[0]).toBe('Reading');
    expect(pool).toContain('Working'); // generic mixed in
  });
  it('unknown category falls back to generic only', () => {
    expect(poolFor('nope')).toEqual(GENERIC_FLAVOR);
  });
});

describe('pickWord', () => {
  it('uses injected rng deterministically (first element at 0)', () => {
    expect(pickWord('read', () => 0)).toBe('Reading');
    expect(pickWord('search', () => 0)).toBe('Searching');
    expect(pickWord('nope', () => 0)).toBe('Working'); // generic[0]
  });
  it('picks the last element near 1', () => {
    const pool = poolFor('edit');
    expect(pickWord('edit', () => 0.999999)).toBe(pool[pool.length - 1]);
  });
  it('defaults rng to Math.random and returns a string from the pool', () => {
    const w = pickWord('think');
    expect(poolFor('think')).toContain(w);
  });
});
