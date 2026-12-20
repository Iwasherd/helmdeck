import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/svelte';
import ProjectList from './ProjectList.svelte';
import { projectsStore } from './model.svelte.js';

const item = (over = {}) => ({
  id: 'p1', name: 'Proj', dir: '/p', worktree: false, pinned: false,
  parentName: null, busy: false, running: false, pending: 0, activeTasks: 0, ...over,
});

beforeEach(() => Object.assign(projectsStore, { list: [], activeId: null, renamingId: null }));
afterEach(() => cleanup());

describe('ProjectList', () => {
  it('shows failed pipelines and incomplete monitoring separately', () => {
    projectsStore.list = [item({ startupStatus: { monitor: {
      failures: [{ branch: 'feature', title: 'Pipeline #42' }],
      errors: ['review check unavailable'],
    } } })];
    const { container } = render(ProjectList);
    expect(container.querySelector('.i-lucide-circle-x').title).toContain('Pipeline #42 failed');
    expect(container.querySelector('.i-lucide-cloud-off').title).toContain('review check unavailable');
  });
  it('renders li per project with data-pid and name', () => {
    projectsStore.list = [item()];
    const { container } = render(ProjectList);
    const li = container.querySelector('li[data-pid="p1"]');
    expect(li).toBeTruthy();
    expect(li.querySelector('.name').textContent).toBe('Proj');
  });

  it('reflects status (busy/running) and active in class', () => {
    projectsStore.activeId = 'p1';
    projectsStore.list = [item({ busy: true })];
    const { container } = render(ProjectList);
    const li = container.querySelector('li');
    expect(li.className).toContain('active');
    expect(li.className).toContain('busy');
  });

  it('shows worktree icon, pending and task badges, pin', () => {
    projectsStore.activeId = 'other';
    projectsStore.list = [item({ worktree: true, parentName: 'Main', pending: 2, activeTasks: 3, pinned: true })];
    const { container } = render(ProjectList);
    expect(container.querySelector('.wt-icon')).toBeTruthy();
    expect(container.querySelector('.need-input').textContent).toBe('2');
    expect(container.querySelector('.need-input .i-lucide-circle-help')).toBeTruthy();
    expect(container.querySelector('.task-run').textContent).toBe('3');
    expect(container.querySelector('.pin')).toBeTruthy();
  });

  it('hides pending badge for the active project', () => {
    projectsStore.activeId = 'p1';
    projectsStore.list = [item({ pending: 4 })];
    const { container } = render(ProjectList);
    expect(container.querySelector('.need-input')).toBeNull();
  });

  it('shows an open MR indicator and highlights new comments', () => {
    projectsStore.list = [item({
      startupStatus: {
        phase: 'ready',
        git: { status: 'up-to-date', checkouts: [] },
        review: { openReviews: 1, newComments: 3, items: [{ num: '!42', title: 'Review me' }] },
      },
    })];
    const { container } = render(ProjectList);
    const indicator = container.querySelector('.review-activity');
    expect(indicator).toBeTruthy();
    expect(indicator.classList.contains('new')).toBe(true);
    expect(indicator.querySelector('.i-lucide-message-square')).toBeTruthy();
    expect(indicator.textContent).toContain('3');
    expect(indicator.title).toContain('!42');
  });

  it('shows task priority and opens the linked tracker task', async () => {
    const openExternal = vi.fn();
    globalThis.deck = { ...(globalThis.deck || {}), openExternal };
    projectsStore.list = [item({
      worktree: true,
      task: {
        phase: 'ready', linked: true, provider: 'linear', key: 'AIR-42', title: 'Fix task sync',
        priorityLabel: 'High', priorityRank: 1, status: 'Started', statusCategory: 'in_progress',
        url: 'https://linear.app/example/AIR-42',
      },
    })];
    const { container } = render(ProjectList);
    const priority = container.querySelector('.task-priority');
    expect(priority.textContent).toBe('P1');
    expect(priority.title).toContain('AIR-42');
    await fireEvent.click(priority);
    expect(openExternal).toHaveBeenCalledWith('https://linear.app/example/AIR-42');
  });

  it('shows a warning when startup rebase is blocked by local changes', () => {
    projectsStore.list = [item({
      startupStatus: {
        phase: 'ready',
        git: { status: 'blocked', checkouts: [{ status: 'blocked', reason: 'dirty' }] },
        review: { openReviews: 0, newComments: 0, items: [] },
      },
    })];
    const { container } = render(ProjectList);
    expect(container.querySelector('.startup-sync.warning').title).toContain('uncommitted changes');
  });

  it('shows when the project agent is resolving rebase conflicts', () => {
    projectsStore.list = [item({
      startupStatus: {
        phase: 'resolving',
        git: { status: 'resolving', checkouts: [{ status: 'resolving', conflicts: ['a.js', 'b.js'] }] },
        review: null,
      },
    })];
    const { container } = render(ProjectList);
    expect(container.querySelector('.startup-sync.resolving').title).toContain('Resolving 2 rebase conflicts');
  });

  it('click selects, right-click opens context menu, dblclick starts rename', async () => {
    projectsStore.list = [item()];
    const onSelect = vi.fn(); const onContextMenu = vi.fn(); const onRenameStart = vi.fn();
    const { container } = render(ProjectList, { props: { onSelect, onContextMenu, onRenameStart } });
    await fireEvent.click(container.querySelector('li'));
    expect(onSelect).toHaveBeenCalledWith('p1');
    await fireEvent.contextMenu(container.querySelector('li'));
    expect(onContextMenu).toHaveBeenCalled();
    await fireEvent.dblClick(container.querySelector('.name'));
    expect(onRenameStart).toHaveBeenCalledWith('p1');
  });

  it('shows an input when renaming and commits on Enter', async () => {
    projectsStore.list = [item({ name: 'Old' })];
    projectsStore.renamingId = 'p1';
    const onRenameCommit = vi.fn();
    const { container } = render(ProjectList, { props: { onRenameCommit } });
    const input = container.querySelector('input.rename-input');
    expect(input).toBeTruthy();
    expect(input.value).toBe('Old');
    await fireEvent.input(input, { target: { value: 'New' } });
    await fireEvent.keyDown(input, { key: 'Enter' });
    expect(onRenameCommit).toHaveBeenCalledWith('p1', 'New', true);
  });

  it('Escape cancels rename (save=false)', async () => {
    projectsStore.list = [item()];
    projectsStore.renamingId = 'p1';
    const onRenameCommit = vi.fn();
    const { container } = render(ProjectList, { props: { onRenameCommit } });
    await fireEvent.keyDown(container.querySelector('input.rename-input'), { key: 'Escape' });
    expect(onRenameCommit).toHaveBeenCalledWith('p1', expect.any(String), false);
  });
});
