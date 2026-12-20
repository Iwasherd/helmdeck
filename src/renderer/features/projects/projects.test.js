import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { flushSync } from 'svelte';
import { cleanup, render } from '@testing-library/svelte';
import { state, sessionState } from '../../entities/session/session.js';
import { projectsStore } from './model.svelte.js';
import { renderProjects } from './projects.js';
import ProjectList from './ProjectList.svelte';

beforeEach(() => {
  Object.assign(state, { projects: [], activeId: null, sessions: new Map() });
  Object.assign(projectsStore, { list: [], activeId: null, renamingId: null });
});
afterEach(cleanup);

describe('sidebar updates with many sessions', () => {
  it('updates a background badge without replacing the list or other rows', () => {
    state.projects = Array.from({ length: 30 }, (_, i) => ({ id: `p${i}`, name: `Session ${i}`, dir: `/p${i}` }));
    state.activeId = 'p0';
    renderProjects();
    const list = projectsStore.list;
    const rows = [...list];
    const { container } = render(ProjectList);
    for (let i = 0; i < 100; i++) {
      sessionState('p20').tasks.set('task', { status: 'running', description: `Progress ${i}` });
      renderProjects();
      flushSync();
    }
    expect(projectsStore.list).toBe(list);
    expect([...projectsStore.list]).toEqual(rows);
    for (let i = 0; i < rows.length; i++) expect(projectsStore.list[i]).toBe(rows[i]);
    expect(container.querySelector('[data-pid="p20"] .task-run').textContent).toBe('1');
    sessionState('p20').tasks.get('task').status = 'completed';
    renderProjects();
    flushSync();
    expect(container.querySelector('[data-pid="p20"] .task-run')).toBeNull();
  });

  it('still reorders, adds, removes and updates project metadata', () => {
    state.projects = [{ id: 'a', name: 'A', dir: '/a' }, { id: 'b', name: 'B', dir: '/b' }];
    renderProjects();
    const a = projectsStore.list[0];
    const { container } = render(ProjectList);
    state.projects[1].pinned = true;
    state.projects[0].name = 'Renamed';
    state.projects[0].startupStatus = { monitor: { errors: ['review check unavailable'], failures: [] } };
    state.projects.push({ id: 'c', name: 'Child', dir: '/c', parentId: 'a' });
    state.activeId = 'c';
    renderProjects();
    flushSync();
    expect(projectsStore.list.map((p) => p.id)).toEqual(['b', 'a', 'c']);
    expect(projectsStore.list[1]).toBe(a);
    expect(a.name).toBe('Renamed');
    expect(a.startupStatus.monitor.errors).toEqual(['review check unavailable']);
    expect(container.querySelector('[data-pid="a"] .i-lucide-cloud-off').title).toContain('review check unavailable');
    expect(projectsStore.list[2]).toMatchObject({ worktree: true, parentName: 'Renamed' });
    expect(projectsStore.activeId).toBe('c');
    state.projects = state.projects.filter((p) => p.id !== 'a');
    renderProjects();
    expect(projectsStore.list.map((p) => p.id)).toEqual(['b', 'c']);
    expect(projectsStore.list[1].worktree).toBe(false);
  });
});
