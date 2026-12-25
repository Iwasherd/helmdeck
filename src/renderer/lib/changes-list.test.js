import { describe, it, expect } from 'vitest';
import { groupChanges } from './changes-list.js';

const sm = (obj) => new Map(Object.entries(obj));

describe('groupChanges', () => {
  it('groups by folder, sorted, with root header rules', () => {
    const g = groupChanges([
      { path: 'src/a.js', status: 'M' },
      { path: 'src/b.js', status: 'A' },
      { path: 'readme', status: '??' },
    ]);
    expect(g.count).toBe(3);
    expect(g.folders.map((f) => f.folder)).toEqual(['', 'src']);
    const root = g.folders.find((f) => f.folder === '');
    expect(root.label).toBe('(root)');
    expect(root.showHeader).toBe(true); // multiple folders → header shown even for root
  });

  it('derives status letter (?? → U) and titles', () => {
    const g = groupChanges([{ path: 'x', status: '??' }, { path: 'y', status: 'D' }]);
    const items = g.folders[0].items;
    expect(items.find((i) => i.path === 'x')).toMatchObject({ letter: 'U', statusTitle: 'Untracked' });
    expect(items.find((i) => i.path === 'y')).toMatchObject({ letter: 'D', statusTitle: 'Deleted' });
  });

  it('attaches diff stats and computes totals from statMap', () => {
    const g = groupChanges(
      [{ path: 'src/a.js', status: 'M' }],
      sm({ 'src/a.js': { added: 10, removed: 3 } }),
    );
    expect(g.folders[0].items[0]).toMatchObject({ added: 10, removed: 3 });
    expect(g.totalAdd).toBe(10);
    expect(g.totalDel).toBe(3);
  });

  it('keeps rename metadata and can use stats keyed by the old path', () => {
    const g = groupChanges(
      [{ path: 'src/new.js', oldPath: 'src/old.js', status: 'R' }],
      sm({ 'src/old.js': { added: 2, removed: 1 } }),
    );
    expect(g.folders[0].items[0]).toMatchObject({
      path: 'src/new.js',
      oldPath: 'src/old.js',
      status: 'R',
      letter: 'R',
      added: 2,
      removed: 1,
    });
  });

  it('single root file: no header (folder==="" and only one folder)', () => {
    const g = groupChanges([{ path: 'only.js', status: 'M' }]);
    expect(g.folders[0].showHeader).toBe(false);
  });

  it('empty input → no folders, zero totals', () => {
    const g = groupChanges([]);
    expect(g).toMatchObject({ count: 0, totalAdd: 0, totalDel: 0, folders: [] });
  });

  it('keeps the folders of each nested repository together', () => {
    const g = groupChanges([
      { path: 'air/src/a.js', status: 'M', repo: 'air', branch: 'main' },
      { path: 'air-infra/main.tf', status: 'M', repo: 'air-infra', branch: 'dev' },
      { path: 'air/readme', status: '??', repo: 'air', branch: 'main' },
      { path: 'air/docs/', status: '??', repo: 'air', branch: 'main' },
    ]);
    expect(g.folders.map((f) => [f.repo, f.branch, f.label, f.showHeader, f.items.map((i) => i.name)])).toEqual([
      ['air', 'main', '(root)', true, ['readme', 'docs/']],
      ['air', 'main', 'src', true, ['a.js']],
      ['air-infra', 'dev', '(root)', false, ['main.tf']],
    ]);
  });
});
