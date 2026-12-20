import { describe, expect, it, vi } from 'vitest';
import { createNotificationInbox } from './notification-inbox.js';

describe('notification inbox', () => {
  it('persists project targets and read state across restarts', () => {
    let stored;
    const publish = vi.fn();
    const options = { load: () => stored, save: (value) => { stored = structuredClone(value); }, publish };
    const inbox = createNotificationInbox(options);
    const [event] = inbox.append({ id: 'p', name: 'Worktree', dir: '/worktree' }, ['Pipeline failed']);
    expect(event.projectId).toBe('p');
    inbox.markRead(event.id);
    const restored = createNotificationInbox(options).snapshot();
    expect(restored.items[0].readAt).toBeGreaterThan(0);
    expect(restored.items[0].dir).toBe('/worktree');
    expect(restored.revision).toBe(2);
    expect(publish).toHaveBeenCalledTimes(2);
  });
  it('bounds history, marks one or all and only clears read events', () => {
    const inbox = createNotificationInbox({ load: () => null, save() {}, publish() {}, limit: 2 });
    inbox.append({ id: 'p' }, ['old']);
    const events = inbox.append({ id: 'p' }, ['first', 'second']);
    inbox.markRead(events[0].id);
    expect(inbox.clearRead().items.map((i) => i.message)).toEqual(['second']);
    inbox.markRead();
    expect(inbox.clearRead().items).toEqual([]);
  });
});
