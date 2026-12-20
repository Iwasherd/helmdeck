import { describe, it, expect, beforeEach } from 'vitest';
import { excludesStore } from './model.svelte.js';
import { openExcludes, closeExcludes, setExcludes } from './excludes.js';

beforeEach(() => Object.assign(excludesStore, { open: false, projectId: '', list: [] }));

describe('excludes logic', () => {
  it('openExcludes fills the store with a copy of the list', () => {
    const src = ['a', 'b'];
    openExcludes('p1', src);
    expect(excludesStore).toMatchObject({ open: true, projectId: 'p1', list: ['a', 'b'] });
    src.push('c'); // copy, not a reference
    expect(excludesStore.list).toEqual(['a', 'b']);
  });

  it('setExcludes updates the list, closeExcludes closes', () => {
    openExcludes('p1', ['a']);
    setExcludes(['x', 'y']);
    expect(excludesStore.list).toEqual(['x', 'y']);
    closeExcludes();
    expect(excludesStore.open).toBe(false);
  });
});
