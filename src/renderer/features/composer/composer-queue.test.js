import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.useRealTimers();
  vi.resetModules();
  delete globalThis.deck;
  localStorage.clear();
});

describe('composer request queue', () => {
  it('keeps an immediate request first while the queue head is crossing the IPC boundary', async () => {
    vi.useFakeTimers();
    let acceptFirst;
    const sendMessage = vi.fn().mockImplementation(() => new Promise((resolve) => { acceptFirst = resolve; }));
    globalThis.deck = { sendMessage };
    localStorage.setItem('deck.kbAutoInject', 'off');

    const [{ state, sessionState }, { composerStore }, composer] = await Promise.all([
      import('../../entities/session/session.js'),
      import('./model.svelte.js'),
      import('./composer.js'),
    ]);
    state.projects = [{ id: 'project', name: 'Project', dir: '/tmp/project' }];
    state.activeId = 'project';
    const session = sessionState('project');
    session.running = true;
    session.busy = true;

    composerStore.text = 'queued first';
    await composer.send();
    expect(session.requestQueue.map((item) => item.text)).toEqual(['queued first']);

    session.busy = false;
    const dispatch = composer.dispatchNextQueued('project');
    await vi.waitFor(() => expect(sendMessage).toHaveBeenCalledOnce());
    expect(session.queueDispatchingId).toBe(session.requestQueue[0].id);

    await vi.advanceTimersByTimeAsync(300);
    composerStore.text = 'urgent next';
    await composer.send(undefined, { immediate: true });

    expect(sendMessage).toHaveBeenCalledOnce();
    expect(session.requestQueue.map((item) => item.text)).toEqual(['urgent next', 'queued first']);

    acceptFirst({ ok: true });
    await dispatch;
    expect(session.requestQueue.map((item) => item.text)).toEqual(['urgent next']);
    expect(session.queueDispatchingId).toBeNull();
  });

  it('queues a monitor task for a background project and delivers it once that agent is idle', async () => {
    const sendMessage = vi.fn().mockResolvedValue({ ok: true });
    globalThis.deck = { sendMessage };
    localStorage.setItem('deck.kbAutoInject', 'off');
    const [{ state, sessionState }, { composerStore }, composer] = await Promise.all([
      import('../../entities/session/session.js'),
      import('./model.svelte.js'),
      import('./composer.js'),
    ]);
    state.projects = [{ id: 'active', name: 'Active', dir: '/a' }, { id: 'worktree', name: 'Worktree', dir: '/w' }];
    state.activeId = 'active';
    composerStore.text = 'my unsent draft';
    const session = sessionState('worktree');
    session.running = true;
    session.busy = true;

    const onStatus = vi.fn();
    expect(composer.queueProjectRequest('worktree', 'Fix the pipeline', { label: 'MR monitor', onStatus })).toBe(true);
    expect(sendMessage).not.toHaveBeenCalled();
    expect(session.requestQueue.map((item) => item.text)).toEqual(['Fix the pipeline']);
    expect(composerStore.text).toBe('my unsent draft');

    session.busy = false;
    await composer.dispatchNextQueued('worktree');
    expect(sendMessage).toHaveBeenCalledWith('worktree', 'Fix the pipeline', expect.objectContaining({ taskId: '' }));
    expect(session.requestQueue).toEqual([]);
    expect(onStatus).toHaveBeenCalledWith('delivered');
  });
});
