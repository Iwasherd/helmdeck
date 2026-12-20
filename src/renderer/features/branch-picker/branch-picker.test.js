import { describe, it, expect } from 'vitest';
import { filterBranches, relTime } from './branch-picker.js';

describe('branch-picker logic', () => {
  it('filterBranches: empty query → [], else matches local+remote tagged', () => {
    const local = [{ name: 'main' }, { name: 'feat/x' }];
    const remote = [{ name: 'origin/feat/y' }];
    expect(filterBranches(local, remote, '')).toEqual([]);
    const r = filterBranches(local, remote, 'feat');
    expect(r.map((x) => [x.b.name, x.remote])).toEqual([
      ['feat/x', false],
      ['origin/feat/y', true],
    ]);
  });

  it('relTime: 0 → empty, recent → "just now"', () => {
    expect(relTime(0)).toBe('');
    expect(relTime(Math.floor(Date.now() / 1000))).toBe('just now');
  });
});
