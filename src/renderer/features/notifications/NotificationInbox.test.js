import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { render, fireEvent, cleanup, waitFor } from '@testing-library/svelte';
import NotificationInbox from './NotificationInbox.svelte';

const event = { id: 'n1', projectId: 'worktree', dir: '/worktree', projectName: 'Feature branch', message: 'Pipeline #42 failed', createdAt: 1000, readAt: null };
let changed;
let nativeOpen;
let dispose;
beforeEach(() => {
  dispose = vi.fn();
  globalThis.deck = {
    listNotifications: vi.fn(async () => ({ revision: 1, items: [event] })),
    onNotificationsChanged: (cb) => { changed = cb; return dispose; },
    onNotificationOpen: (cb) => { nativeOpen = cb; return dispose; },
    markNotificationRead: vi.fn(async () => ({ revision: 2, items: [{ ...event, readAt: 2000 }] })),
    clearReadNotifications: vi.fn(async () => ({ revision: 3, items: [] })),
    monitorActivity: vi.fn(async () => ({
      runs: [{ startedAt: Date.now() - 60_000, finishedAt: Date.now() - 55_000, durationMs: 5000, checkouts: 3, mrs: 2, eventCount: 1, errorCount: 1, errors: ['B · b: review check unavailable (HTTP 502)'] }],
      dispatches: [{ id: 'd1', at: Date.now() - 50_000, projectId: 'worktree', dir: '/worktree', projectName: 'Feature branch', kind: 'ci', label: 'MR monitor · CI failed', status: 'delivered', detail: '', history: [{ status: 'sent', at: Date.now() - 50_000 }, { status: 'delivered', at: Date.now() - 40_000 }] }],
    })),
    onMonitorActivityChanged: () => dispose,
  };
});
afterEach(() => { cleanup(); delete globalThis.deck; });

it('shows unread count, opens the exact worktree and marks the event read', async () => {
  const onOpen = vi.fn();
  const view = render(NotificationInbox, { onOpen });
  await waitFor(() => expect(view.getByRole('button', { name: 'Notifications (1 unread)' })).toBeTruthy());
  await fireEvent.click(view.getByRole('button', { name: 'Notifications (1 unread)' }));
  await fireEvent.click(view.getByText('Pipeline #42 failed'));
  await waitFor(() => expect(onOpen).toHaveBeenCalledWith(event));
  expect(globalThis.deck.markNotificationRead).toHaveBeenCalledWith('n1');
  view.unmount();
  expect(dispose).toHaveBeenCalledTimes(2);
});

it('keeps deleted-project notifications unread and displays navigation errors', async () => {
  const view = render(NotificationInbox, { onOpen: async () => { throw new Error('Project removed'); } });
  await nativeOpen(event);
  expect(view.getByRole('alert').textContent).toBe('Project removed');
  expect(globalThis.deck.markNotificationRead).not.toHaveBeenCalled();
});

it('does not overwrite a live update with a stale initial response', async () => {
  let resolve;
  globalThis.deck.listNotifications.mockReturnValue(new Promise((done) => { resolve = done; }));
  const view = render(NotificationInbox);
  await waitFor(() => expect(globalThis.deck.listNotifications).toHaveBeenCalled());
  changed({ revision: 2, items: [event] });
  resolve({ revision: 1, items: [] });
  await waitFor(() => expect(view.getByRole('button', { name: 'Notifications (1 unread)' })).toBeTruthy());
});

it('filters unread events and clears read history', async () => {
  const view = render(NotificationInbox);
  await waitFor(() => expect(view.getByRole('button', { name: 'Notifications (1 unread)' })).toBeTruthy());
  await fireEvent.click(view.getByRole('button', { name: 'Notifications (1 unread)' }));
  await fireEvent.click(view.getByRole('button', { name: 'Mark all read' }));
  await waitFor(() => expect(view.getByRole('button', { name: 'Unread (0)' })).toBeTruthy());
  await fireEvent.click(view.getByRole('button', { name: 'Unread (0)' }));
  expect(view.getByText('No unread notifications')).toBeTruthy();
  await fireEvent.click(view.getByRole('button', { name: 'Clear read notifications' }));
  expect(globalThis.deck.clearReadNotifications).toHaveBeenCalled();
});

it('shows MR monitor metrics and opens the checkout of a dispatched task', async () => {
  const onOpen = vi.fn();
  const view = render(NotificationInbox, { onOpen });
  await waitFor(() => expect(view.getByRole('button', { name: 'Notifications (1 unread)' })).toBeTruthy());
  await fireEvent.click(view.getByRole('button', { name: 'Notifications (1 unread)' }));
  await fireEvent.click(view.getByRole('button', { name: 'MR monitor' }));
  await waitFor(() => expect(view.getByText(/3 checkouts · 2 open MRs/)).toBeTruthy());
  expect(view.getByText('Errors in the last check (1)')).toBeTruthy();
  expect(view.getByText('B · b: review check unavailable (HTTP 502)')).toBeTruthy();
  await fireEvent.click(view.getByText('MR monitor · CI failed'));
  await waitFor(() => expect(onOpen).toHaveBeenCalledWith({ projectId: 'worktree', dir: '/worktree' }));
});
