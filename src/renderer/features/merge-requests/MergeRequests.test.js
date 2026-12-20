import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { render, fireEvent, cleanup, waitFor } from '@testing-library/svelte';
import MergeRequests from './MergeRequests.svelte';
import { mergeRequestsStore as s } from './model.svelte.js';
import { closeMergeRequests, loadMergeRequests } from './merge-requests.js';

const item = {
  ref: { provider: 'gitlab', host: 'gitlab.com', dir: '/repo', iid: 4347 }, num: '!4347', title: 'Reply to quote status inquiries',
  url: 'https://gitlab.com/g/repo/-/merge_requests/4347', repo: '', state: 'opened', draft: false, conflicts: true,
  branch: 'air-3557', base: 'main', createdAt: '2026-10-22T10:00:00Z', updatedAt: '2026-10-27T08:00:00Z',
  author: { username: 'me', name: 'Alex' },
  reviewers: [{ id: 'gid://gitlab/User/7', username: 'rev', name: 'Rita Reviewer', state: 'requested_changes', approved: false }],
  pipeline: 'success', approvals: { approved: false, required: 1, left: 1, by: [] }, threads: { resolvable: 3, resolved: 0 },
};
const list = { status: 'ok', host: 'gitlab.com', me: 'me', errors: [], counts: { opened: 3, merged: 99, closed: 12, all: 114 }, items: [item], more: false };
const discussion = {
  id: 'd1', ref: { provider: 'gitlab', iid: 4347, discussion: 'd1' }, system: false, resolvable: true, resolved: false, file: 'a.js', line: 4,
  notes: [{ id: 1, author: 'rev', name: 'Rita Reviewer', body: 'Please <b>rename</b>, see [docs](/g/repo/-/wikis/naming)<script>window.hacked = 1</script><img src=x onerror="window.hacked = 1">', createdAt: '2026-10-23T10:00:00Z', system: false }],
};
const activity = { id: 'd2', ref: {}, system: true, resolvable: false, resolved: false, file: '', line: null,
  notes: [{ id: 2, author: 'me', name: 'Alex', body: 'added 1 commit', createdAt: '2026-10-23T11:00:00Z', system: true }] };

beforeEach(async () => {
  globalThis.deck = {
    forgeMergeRequests: vi.fn(async () => list),
    forgeMergeRequest: vi.fn(async () => ({ status: 'ok', me: 'me', mr: { ...item, description: '## Why\n\n| Case | Action |\n| -- | -- |\n| A | B |' }, discussions: [discussion, activity] })),
    forgeRerequestReview: vi.fn(async () => ({ ok: true })),
    forgeReply: vi.fn(async () => ({ ok: true })),
    forgeResolve: vi.fn(async () => ({ ok: true })),
    openExternal: vi.fn(),
  };
  Object.assign(s, { open: true, dir: '/repo', projectName: 'acme', scope: 'authored', state: 'opened', data: null, error: '', detail: null, busy: '' });
  await loadMergeRequests();
});
afterEach(() => { cleanup(); closeMergeRequests(); delete globalThis.deck; });

it('lists merge requests with counts and status pills, and switches tabs and scope', async () => {
  const view = render(MergeRequests);
  expect(view.getByText('Reply to quote status inquiries')).toBeTruthy();
  expect(view.getByRole('tab', { name: 'Merged 99' })).toBeTruthy();
  expect(view.getByText('Conflicts')).toBeTruthy();
  expect(view.getByLabelText('Pipeline passed')).toBeTruthy();
  expect(view.getByText('0 of 1 Approvals')).toBeTruthy();
  expect(view.getByText('0 of 3')).toBeTruthy();

  await fireEvent.click(view.getByRole('tab', { name: 'Merged 99' }));
  expect(globalThis.deck.forgeMergeRequests).toHaveBeenLastCalledWith('/repo', { scope: 'authored', state: 'merged' });
  await fireEvent.click(view.getByRole('radio', { name: 'Review requests' }));
  expect(globalThis.deck.forgeMergeRequests).toHaveBeenLastCalledWith('/repo', { scope: 'review', state: 'opened' });

  await fireEvent.input(view.getByLabelText('Search merge requests'), { target: { value: 'nothing like it' } });
  await waitFor(() => expect(view.getByText('No merge requests match the search.')).toBeTruthy());
});

it('drills into an MR to read comments as plain text, reply and re-request a review', async () => {
  const view = render(MergeRequests);
  await fireEvent.click(view.getByText('Reply to quote status inquiries'));
  await waitFor(() => expect(view.getByRole('heading', { name: 'Why' })).toBeTruthy());
  expect(globalThis.deck.forgeMergeRequest).toHaveBeenCalledWith('/repo', 4347);
  expect(view.getByText('rename').tagName).toBe('B');
  expect(document.querySelector('.md script, .md img')).toBeNull();
  await fireEvent.click(view.getByRole('link', { name: 'docs' }));
  expect(globalThis.deck.openExternal).toHaveBeenCalledWith('https://gitlab.com/g/repo/-/wikis/naming');
  expect(view.getByRole('cell', { name: 'B' })).toBeTruthy();
  expect(window.hacked).toBeUndefined();
  expect(view.getByText('a.js:4')).toBeTruthy();
  expect(view.queryByText('added 1 commit')).toBeNull();
  await fireEvent.click(view.getByLabelText('Show activity'));
  expect(view.getByText('added 1 commit')).toBeTruthy();

  await fireEvent.click(view.getByRole('button', { name: 'Re-request review from Rita Reviewer' }));
  await waitFor(() => expect(globalThis.deck.forgeRerequestReview).toHaveBeenCalledWith('/repo', 4347, 'gid://gitlab/User/7'));
  await waitFor(() => expect(globalThis.deck.forgeMergeRequest).toHaveBeenCalledTimes(2));

  await fireEvent.click(view.getByRole('button', { name: 'Reply' }));
  await fireEvent.input(view.getByLabelText('Reply'), { target: { value: '  Renamed  ' } });
  await fireEvent.click(view.getByRole('button', { name: 'Reply' }));
  await waitFor(() => expect(globalThis.deck.forgeReply).toHaveBeenCalledWith('/repo', { ...discussion.ref, dir: '/repo' }, 'Renamed'));
  await waitFor(() => expect(view.queryByLabelText('Reply')).toBeNull());

  await fireEvent.click(view.getByRole('button', { name: 'Back to merge requests' }));
  expect(view.getByRole('tab', { name: 'Open 3' })).toBeTruthy();
});

it('opens the diff in Review and closes the dialog, keeping it open on failure', async () => {
  const onOpenReview = vi.fn(async () => { throw new Error('Open a project first'); });
  const view = render(MergeRequests, { onOpenReview });
  await fireEvent.click(view.getByText('Reply to quote status inquiries'));
  await fireEvent.click(view.getByRole('button', { name: /Open diff in Review/ }));
  await waitFor(() => expect(view.getByRole('alert').textContent).toContain('Open a project first'));
  expect(onOpenReview).toHaveBeenCalledWith(item);

  onOpenReview.mockResolvedValue(undefined);
  await fireEvent.click(view.getByRole('button', { name: /Open diff in Review/ }));
  await waitFor(() => expect(view.queryByRole('dialog')).toBeNull());
});

it('explains when GitLab is not connected', async () => {
  globalThis.deck.forgeMergeRequests.mockResolvedValue({ status: 'no-auth', host: 'gitlab.com' });
  await loadMergeRequests();
  const view = render(MergeRequests);
  expect(view.getByRole('alert').textContent).toContain('Connect gitlab.com in Review to see merge requests.');
});

it('resolves a thread and hands a thread prompt to the chat without posting anything', async () => {
  const onAsk = vi.fn(async () => {});
  const view = render(MergeRequests, { onAsk });
  await fireEvent.click(view.getByText('Reply to quote status inquiries'));
  await waitFor(() => expect(view.getByRole('button', { name: 'Resolve' })).toBeTruthy());

  await fireEvent.click(view.getByRole('button', { name: 'Resolve' }));
  await waitFor(() => expect(globalThis.deck.forgeResolve).toHaveBeenCalledWith('/repo', { ...discussion.ref, dir: '/repo' }, true));
  await waitFor(() => expect(globalThis.deck.forgeMergeRequest).toHaveBeenCalledTimes(2));

  await fireEvent.click(view.getByRole('button', { name: 'Draft reply' }));
  await waitFor(() => expect(view.queryByRole('dialog')).toBeNull());
  const prompt = onAsk.mock.calls[0][0];
  expect(prompt).toMatch(/^Draft a reply to this review thread\..*do not post it/s);
  expect(prompt).toContain('Merge request !4347 "Reply to quote status inquiries" (https://gitlab.com/g/repo/-/merge_requests/4347), branch air-3557 → main');
  expect(prompt).toContain('Review thread (a.js:4, unresolved):\n\nRita Reviewer (@rev):\nPlease <b>rename</b>');
  expect(prompt).not.toContain('added 1 commit');
  expect(globalThis.deck.forgeReply).not.toHaveBeenCalled();
});
