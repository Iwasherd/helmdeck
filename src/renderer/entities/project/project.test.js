import { describe, it, expect } from 'vitest';
import { orderProjects, isExcluded, isPathExcluded } from './project.js';

const names = (rows) => rows.map(({ p, worktree }) => `${worktree ? '  ' : ''}${p.name}`);

describe('orderProjects', () => {
  it('sorts top-level projects alphabetically', () => {
    const out = orderProjects([{ id: '1', name: 'Beta' }, { id: '2', name: 'Alpha' }]);
    expect(names(out)).toEqual(['Alpha', 'Beta']);
    expect(out.every((r) => !r.worktree)).toBe(true);
  });

  it('puts pinned projects ahead of the rest (each group alphabetical)', () => {
    const out = orderProjects([
      { id: '1', name: 'Zeta' },
      { id: '2', name: 'Apple', pinned: true },
      { id: '3', name: 'Mango' },
      { id: '4', name: 'Berry', pinned: true },
    ]);
    expect(names(out)).toEqual(['Apple', 'Berry', 'Mango', 'Zeta']);
  });

  it('places worktrees right under their parent, marked worktree', () => {
    const out = orderProjects([
      { id: 'p', name: 'Main' },
      { id: 'w2', name: 'wt-b', parentId: 'p' },
      { id: 'w1', name: 'wt-a', parentId: 'p' },
      { id: 'o', name: 'Other' },
    ]);
    expect(names(out)).toEqual(['Main', '  wt-a', '  wt-b', 'Other']);
    const main = out.find((r) => r.p.id === 'p');
    const wt = out.find((r) => r.p.id === 'w1');
    expect(main.worktree).toBe(false);
    expect(wt.worktree).toBe(true);
  });

  it('orders a parent worktree group by task priority and status', () => {
    const task = (priorityRank, statusCategory) => ({ phase: 'ready', linked: true, priorityRank, statusCategory });
    const out = orderProjects([
      { id: 'p', name: 'Main' },
      { id: 'none', name: 'AIR-30', parentId: 'p' },
      { id: 'medium', name: 'AIR-20', parentId: 'p', task: task(2, 'in_progress') },
      { id: 'todo', name: 'AIR-11', parentId: 'p', task: task(1, 'todo') },
      { id: 'blocked', name: 'AIR-12', parentId: 'p', task: task(1, 'blocked') },
    ]);
    expect(names(out)).toEqual(['Main', '  AIR-12', '  AIR-11', '  AIR-20', '  AIR-30']);
  });

  it('treats a worktree as top-level when its parent is missing', () => {
    const out = orderProjects([{ id: 'w', name: 'Orphan', parentId: 'gone' }]);
    expect(names(out)).toEqual(['Orphan']);
    expect(out[0].worktree).toBe(false);
  });
});

describe('isExcluded', () => {
  const project = { dir: '/repo', excludes: ['node_modules', 'src/gen'] };

  it('matches an exact excluded path', () => {
    expect(isExcluded(project, '/repo/node_modules')).toBe(true);
  });

  it('matches a descendant of an excluded path', () => {
    expect(isExcluded(project, '/repo/src/gen/api.ts')).toBe(true);
  });

  it('does not match a sibling sharing a prefix', () => {
    expect(isExcluded(project, '/repo/src/generated')).toBe(false);
  });

  it('does not match unrelated paths', () => {
    expect(isExcluded(project, '/repo/src/app.ts')).toBe(false);
  });

  it('handles a project with no excludes', () => {
    expect(isExcluded({ dir: '/repo' }, '/repo/anything')).toBe(false);
  });
});

describe('isPathExcluded (rel paths — used by the review panel)', () => {
  const ex = ['node_modules', 'src/gen', 'svc-a/dist'];

  it('matches an exact rule and any descendant', () => {
    expect(isPathExcluded('node_modules', ex)).toBe(true);
    expect(isPathExcluded('src/gen/api.ts', ex)).toBe(true);
    expect(isPathExcluded('svc-a/dist/bundle.js', ex)).toBe(true); // microservice-prefixed review id
  });

  it('does not match a sibling sharing a prefix or an unrelated path', () => {
    expect(isPathExcluded('src/generated/x.ts', ex)).toBe(false);
    expect(isPathExcluded('svc-b/dist/x.js', ex)).toBe(false);
    expect(isPathExcluded('src/app.ts', ex)).toBe(false);
  });

  it('empty/missing rules exclude nothing', () => {
    expect(isPathExcluded('anything', [])).toBe(false);
    expect(isPathExcluded('anything', undefined)).toBe(false);
  });
});
