import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fsStore } from './model.svelte.js';
import { buildSections, highlightParts, rankFiles, configureFileSearch, openResult, move } from './filesearch.js';

beforeEach(() => Object.assign(fsStore, { open: true, scope: 'all', query: '', sections: [], results: [], selected: 0, loading: false }));
afterEach(() => configureFileSearch({ onOpen: () => {} }));

describe('filesearch logic', () => {
  it('rankFiles: empty query returns structured file results', () => {
    const r = rankFiles(['src/a.js', 'b.js'], '');
    expect(r[0]).toMatchObject({ rel: 'src/a.js', name: 'a.js', dir: 'src/', type: 'file' });
    expect(r[1]).toMatchObject({ rel: 'b.js', name: 'b.js', dir: '', type: 'file' });
  });

  it('rankFiles: query keeps only fuzzy matches', () => {
    const r = rankFiles(['src/app.js', 'src/readme.md', 'zzz.txt'], 'app');
    expect(r.some((x) => x.rel === 'src/app.js')).toBe(true);
    expect(r.some((x) => x.rel === 'zzz.txt')).toBe(false);
  });

  it('move wraps selection within results', () => {
    fsStore.results = [{ rel: 'a' }, { rel: 'b' }];
    fsStore.selected = 0;
    move(1); expect(fsStore.selected).toBe(1);
    move(1); expect(fsStore.selected).toBe(0);
    move(-1); expect(fsStore.selected).toBe(1);
  });

  it('openResult fires onOpen(rel,line) and closes', () => {
    const onOpen = vi.fn();
    configureFileSearch({ onOpen });
    openResult({ rel: 'src/x.js', line: 12 });
    expect(onOpen).toHaveBeenCalledWith('src/x.js', 12);
    expect(fsStore.open).toBe(false);
  });

  it('buildSections keeps recent, files, and text in a predictable order', () => {
    const sections = buildSections({
      scope: 'all', query: '',
      recentItems: [{ id: 'r' }], fileItems: [{ id: 'f' }], textItems: [],
    });
    expect(sections.map((section) => section.id)).toEqual(['recent', 'files']);
  });

  it('highlightParts marks fuzzy characters without changing the label', () => {
    const parts = highlightParts('FileSearch.svelte', 'fss');
    expect(parts.map((part) => part.text).join('')).toBe('FileSearch.svelte');
    expect(parts.filter((part) => part.hit).map((part) => part.text).join('')).toBe('FSs');
  });
});
