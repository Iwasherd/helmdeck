import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/svelte';
import { projectTicketsStore as s } from './model.svelte.js';
import ProjectTickets from './ProjectTickets.svelte';

beforeEach(() => {
  Object.assign(s, {
    open: true, projectId: 'root', projectName: 'Acme', loading: false, error: '', creating: '', filter: 'all',
    snapshot: { provider: 'linear', scope: 'AIR', assignee: 'Current user', fetchedAt: 123, worktreeError: '', tickets: [
      { key: 'AIR-12', title: 'Routing', status: 'In Review', priorityLabel: 'High', url: 'https://tracker/12', worktrees: [{ path: '/wt/12', branch: 'air-12-routing' }] },
      { key: 'AIR-13', title: 'Booking', status: 'Backlog', priorityLabel: 'Low', url: 'https://tracker/13', worktrees: [] },
    ] },
  });
});
afterEach(cleanup);

it('shows existing and missing worktrees, filters and opens an existing checkout', async () => {
  const onOpen = vi.fn();
  const { getByRole, queryByText, getByText } = render(ProjectTickets, { props: { onCreate: vi.fn(), onOpen } });
  expect(getByRole('button', { name: 'Create worktree' })).toBeEnabled();
  expect(getByText('In Review')).toBeTruthy();
  await fireEvent.click(getByRole('radio', { name: 'With worktree' }));
  expect(queryByText('AIR-13 · Booking')).toBeNull();
  await fireEvent.click(getByRole('button', { name: 'Open worktree · air-12-routing' }));
  expect(onOpen).toHaveBeenCalledWith('root', expect.objectContaining({ path: '/wt/12' }));
  expect(s.open).toBe(false);
});

it('makes unknown worktree status explicit and disables creation', () => {
  s.snapshot.worktreeError = 'Git unavailable';
  const { getByRole, getByText } = render(ProjectTickets, { props: { onCreate: vi.fn(), onOpen: vi.fn() } });
  expect(getByRole('button', { name: 'Create worktree' })).toBeDisabled();
  expect(getByText('Worktree status unknown')).toBeTruthy();
  expect(getByRole('alert').textContent).toContain('Git unavailable');
});

it('offers Analyze only for a ticket with a branch and Create otherwise', async () => {
  const onAnalyze = vi.fn();
  const { getByRole } = render(ProjectTickets, { props: { onCreate: vi.fn(), onOpen: vi.fn(), onAnalyze } });
  // AIR-13 has no worktree → Create worktree; AIR-12 has a worktree → Analyze.
  expect(getByRole('button', { name: 'Create worktree' })).toBeTruthy();
  await fireEvent.click(getByRole('button', { name: 'Analyze' }));
  expect(onAnalyze).toHaveBeenCalledWith('root', expect.objectContaining({ key: 'AIR-12' }));
});

it('distinguishes a failed lookup from a verified empty list', () => {
  s.snapshot = null;
  s.error = 'Tracker authentication expired';
  const { getByRole, queryByText } = render(ProjectTickets, { props: { onCreate: vi.fn(), onOpen: vi.fn() } });
  expect(getByRole('alert').textContent).toContain('Tracker authentication expired');
  expect(queryByText('No unfinished tickets assigned to you in this project.')).toBeNull();
});
