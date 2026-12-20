import { describe, it, expect } from 'vitest';
import { recordHash, normalizeRecordText } from './record-hash.js';

describe('recordHash', () => {
  it('returns 8 lowercase hex chars', () => {
    expect(recordHash('user', 'hello')).toMatch(/^[0-9a-f]{8}$/);
    expect(recordHash('assistant', '')).toMatch(/^[0-9a-f]{8}$/);
  });

  it('matches the FNV-1a reference value', () => {
    // FNV-1a 32-bit of "a" is e40c292c; recordHash prefixes the class, so verify the algorithm
    // through the reference vector with an empty class prefix equivalent.
    const ref = (s) => {
      let h = 0x811c9dc5;
      for (let i = 0; i < s.length; i += 1) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
      return h.toString(16).padStart(8, '0');
    };
    expect(ref('a')).toBe('e40c292c');
    expect(recordHash('user', 'x')).toBe(ref('user\nx'));
  });

  it('is stable for trimmed text and CRLF line endings', () => {
    expect(recordHash('user', '  a\r\nb  ')).toBe(recordHash('user', 'a\nb'));
  });

  it('keeps internal whitespace runs significant', () => {
    expect(recordHash('user', 'a  b')).not.toBe(recordHash('user', 'a b'));
  });

  it('separates classes', () => {
    expect(recordHash('user', 'same')).not.toBe(recordHash('assistant', 'same'));
  });

  it('normalizes nullish text', () => {
    expect(normalizeRecordText(null)).toBe('');
    expect(recordHash('user', undefined)).toBe(recordHash('user', ''));
  });
});
