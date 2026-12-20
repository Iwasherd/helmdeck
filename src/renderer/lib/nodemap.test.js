import { describe, it, expect } from 'vitest';
import { parseNodemap } from './nodemap.js';

describe('parseNodemap', () => {
  it('parses valid JSON object', () => {
    expect(parseNodemap('{"n1":"foo.js:10"}')).toEqual({ n1: 'foo.js:10' });
  });

  it('returns {} for empty / falsy input', () => {
    expect(parseNodemap('')).toEqual({});
    expect(parseNodemap(null)).toEqual({});
    expect(parseNodemap(undefined)).toEqual({});
  });

  it('returns {} for invalid JSON', () => {
    expect(parseNodemap('{not json')).toEqual({});
  });

  it('returns {} for non-object JSON (array, number, string)', () => {
    expect(parseNodemap('42')).toEqual({});
    expect(parseNodemap('"x"')).toEqual({});
    // an array is an object in JS; the function passes it through as is (characterizing current behavior)
    expect(parseNodemap('[1,2]')).toEqual([1, 2]);
  });
});
