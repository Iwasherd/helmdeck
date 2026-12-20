import { describe, it, expect } from 'vitest';
import { fuzzyScore } from './fuzzy.js';

describe('fuzzyScore', () => {
  it('returns -1 when query chars are not all present in order', () => {
    expect(fuzzyScore('xyz', 'src/app.js')).toBe(-1);
    expect(fuzzyScore('jsa', 'app.js')).toBe(-1); // order matters
  });

  it('scores a subsequence match positively', () => {
    expect(fuzzyScore('app', 'src/app.js')).toBeGreaterThan(0);
  });

  it('rewards basename substring match', () => {
    const inName = fuzzyScore('app', 'src/app.js');     // 'app' is a substring of the basename
    const spread = fuzzyScore('arc', 'a/r/c/x.js');     // same characters, but scattered, not in the basename
    expect(inName).toBeGreaterThan(spread);
  });

  it('prefers shorter paths for equal matches', () => {
    const short = fuzzyScore('app', 'app.js');
    const long = fuzzyScore('app', 'app.js.very.long.suffix.name');
    expect(short).toBeGreaterThan(long);
  });

  it('is case-insensitive', () => {
    expect(fuzzyScore('APP', 'src/App.JS')).toBeGreaterThan(0);
  });
});
