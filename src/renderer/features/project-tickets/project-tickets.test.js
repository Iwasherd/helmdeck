import { beforeEach, describe, expect, it, vi } from 'vitest';
import { state } from '../../entities/session/session.js';
import { projectTicketsStore as s } from './model.svelte.js';
import { closeProjectTickets, createTicketWorktree, loadProjectTickets, openProjectTickets } from './project-tickets.js';
import deck from '../../shared/ipc/deck.js';

vi.mock('../../shared/ipc/deck.js', () => ({ default: { assignedTickets: vi.fn() } }));
const ticket = { key: 'AIR-12', title: 'Fix', url: 'https://tracker/12', worktrees: [] };
const snapshot = () => ({ projectId: 'root', tickets: [ticket], worktreeError: '' });
beforeEach(() => {
  closeProjectTickets();
  Object.assign(s, { snapshot: null, creating: '', error: '' });
  state.projects = [{ id: 'root', name: 'Acme' }, { id: 'child', name: 'Worktree', parentId: 'root' }, { id: 'other', name: 'Other' }];
  state.activeId = 'child';
  deck.assignedTickets.mockReset().mockResolvedValue(snapshot());
});

describe('project tickets orchestration', () => {
  it('queries the parent project from a worktree and preserves the snapshot on refresh failure', async () => {
    await openProjectTickets();
    expect(deck.assignedTickets).toHaveBeenCalledWith('root', { refresh: false });
    expect(s.projectName).toBe('Acme');
    deck.assignedTickets.mockRejectedValueOnce(new Error('Auth expired'));
    await loadProjectTickets(true);
    expect(s.snapshot.tickets).toHaveLength(1);
    expect(s.error).toBe('Auth expired');
  });

  it('does not show a late response in another project or reopen a closed panel', async () => {
    let finish;
    deck.assignedTickets.mockImplementationOnce(() => new Promise((r) => { finish = r; }));
    const old = openProjectTickets('root');
    await openProjectTickets('other');
    finish({ ...snapshot(), projectId: 'root' });
    await old;
    expect(s.projectId).toBe('other');
    closeProjectTickets();
    expect(s.open).toBe(false);
  });

  it('rechecks worktrees before creation and opens a newly discovered existing checkout instead', async () => {
    await openProjectTickets();
    const worktree = { path: '/existing', branch: 'air-12-fix', projectId: null };
    deck.assignedTickets.mockResolvedValueOnce({ ...snapshot(), tickets: [{ ...ticket, worktrees: [worktree] }] });
    const create = vi.fn(); const open = vi.fn();
    await createTicketWorktree(ticket, create, open);
    expect(create).not.toHaveBeenCalled();
    expect(open).toHaveBeenCalledWith('root', worktree);
  });

  it('never creates when Git status is unknown and restores the list after cancellation', async () => {
    await openProjectTickets();
    const create = vi.fn().mockResolvedValue(null);
    deck.assignedTickets.mockResolvedValueOnce({ ...snapshot(), worktreeError: 'Git unavailable' });
    await createTicketWorktree(ticket, create, vi.fn());
    expect(create).not.toHaveBeenCalled();
    expect(s.error).toBe('Git unavailable');
    s.snapshot.worktreeError = '';
    deck.assignedTickets.mockResolvedValue(snapshot());
    await createTicketWorktree(ticket, create, vi.fn());
    expect(create).toHaveBeenCalledWith('root', ticket);
    expect(s.open).toBe(true);
  });
});
