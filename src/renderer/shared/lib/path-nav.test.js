import { describe, it, expect } from 'vitest';
import { breadcrumbs } from './path-nav.js';

describe('breadcrumbs', () => {
  it('builds clickable segments with accumulated paths', () => {
    expect(breadcrumbs('/a/b')).toEqual([
      { label: '/', path: '/' },
      { label: 'a', path: '/a' },
      { label: 'b', path: '/a/b' },
    ]);
  });

  it('root and empty collapse to a single "/" crumb', () => {
    expect(breadcrumbs('/')).toEqual([{ label: '/', path: '/' }]);
    expect(breadcrumbs('')).toEqual([{ label: '/', path: '/' }]);
  });
});
