import { afterEach, describe, expect, it, vi } from 'vitest';
import { createWorktreeMonitor, latestPipelines, MONITOR_INTERVAL } from './worktree-monitor.js';

afterEach(() => vi.useRealTimers());
function fixture() {
  const storage = new Map();
  const opts = {
    listProjects: () => [{ id: 'a', name: 'A', dir: '/a' }, { id: 'b', name: 'B', dir: '/b' }],
    discover: async (dir) => [dir], getBranch: async (dir) => dir.slice(1),
    getReviewActivity: vi.fn(async () => ({ status: 'no-pr', reviews: [] })),
    listPipelines: vi.fn(async () => ({ pipelines: [] })),
    load: (key) => storage.get(key), save: (key, value) => storage.set(key, value),
    onStatus: vi.fn(), notify: vi.fn(), dispatch: vi.fn(),
  };
  return { opts, monitor: createWorktreeMonitor(opts) };
}
const failure = { id: 3, provider: 'gitlab', refName: 'a', status: 'failed', title: 'Pipeline #3', updatedAt: 'now' };

describe('worktree monitoring', () => {
  it('queries the branch of each checkout and persists notification deduplication across restarts', async () => {
    const { opts, monitor } = fixture();
    opts.listPipelines.mockResolvedValue({ pipelines: [failure] });
    await monitor.tick();
    expect(opts.listPipelines).toHaveBeenCalledWith('/a', { ref: 'a', limit: 100 });
    expect(opts.listPipelines).toHaveBeenCalledWith('/b', { ref: 'b', limit: 100 });
    expect(opts.notify).toHaveBeenCalledTimes(1);
    // No open MR on these branches: notify only, never send an agent to push.
    expect(opts.dispatch).not.toHaveBeenCalled();
    await monitor.tick();
    await createWorktreeMonitor(opts).tick();
    expect(opts.notify).toHaveBeenCalledTimes(1);
  });

  it('baselines historical comments and reports new comments once', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-23T10:00:00Z'));
    const { opts, monitor } = fixture();
    opts.listProjects = () => [{ id: 'a', dir: '/a' }];
    const comments = [{ id: 'old', createdAt: '2026-09-22T10:00:00Z' }];
    opts.getReviewActivity.mockImplementation(async () => ({ status: 'ok', reviews: [{ url: 'https://example.org/pr/1', comments }] }));
    const single = createWorktreeMonitor(opts);
    await single.tick();
    expect(opts.notify).not.toHaveBeenCalled();
    vi.advanceTimersByTime(MONITOR_INTERVAL);
    comments.push({ id: 'new', createdAt: '2026-09-23T10:01:00Z' });
    await single.tick();
    await single.tick();
    expect(opts.notify).toHaveBeenCalledTimes(1);
    expect(opts.notify.mock.calls[0][1][0]).toContain('1 new PR/MR comments');
    monitor.stop();
  });

  it('dispatches one task per new CI failure, comment batch and conflict to the checkout chat', async () => {
    const { opts } = fixture();
    opts.listProjects = () => [{ id: 'a', name: 'A', dir: '/a' }];
    const review = { url: 'https://gitlab.example/mr/7', num: '!7', title: 'Routing', base: 'main', hasConflicts: false,
      comments: [{ id: 'old', author: 'rev', createdAt: '2026-09-22T10:00:00Z' }] };
    opts.getReviewActivity.mockImplementation(async () => ({ status: 'ok', reviews: [review] }));
    const monitor = createWorktreeMonitor(opts);
    await monitor.tick();
    expect(opts.dispatch).not.toHaveBeenCalled();

    review.comments = [...review.comments, { id: 'new', author: 'rev', createdAt: '2026-09-23T10:00:00Z' }];
    review.hasConflicts = true;
    opts.listPipelines.mockResolvedValue({ pipelines: [failure] });
    await monitor.tick();
    await monitor.tick();
    expect(opts.dispatch).toHaveBeenCalledTimes(1);
    const [project, tasks] = opts.dispatch.mock.calls[0];
    expect(project.id).toBe('a');
    expect(tasks.map((task) => task.kind)).toEqual(['comments', 'conflict', 'ci']);
    expect(tasks[0].prompt).toContain('comment id new');
    expect(tasks[0].prompt).not.toContain('comment id old');
    expect(tasks[0].prompt).toContain('do not change code for these comments yet');
    expect(tasks[2].prompt).toContain('Pipeline #3 failed on branch a of !7');
    for (const task of tasks) {
      expect(task.prompt).toContain('rebase onto origin/main');
      expect(task.prompt).toContain('--force-with-lease');
      expect(task.prompt).toContain('forge_retry_pipeline');
      expect(task.prompt).toContain('Do not reply on or resolve MR threads');
    }
  });

  it('reports a run summary with counts, dispatched task kinds and failure reasons', async () => {
    const { opts } = fixture();
    opts.onRun = vi.fn();
    opts.getReviewActivity.mockImplementation(async (dir) => (dir === '/a'
      ? { status: 'ok', reviews: [{ url: 'https://example.org/pr/1', comments: [] }] }
      : { status: 'error', reviews: [], errors: ['HTTP 502'] }));
    opts.listPipelines.mockImplementation(async (_dir, { ref }) => ({ pipelines: [{ ...failure, refName: ref }] }));
    await createWorktreeMonitor(opts).tick();
    expect(opts.onRun).toHaveBeenCalledTimes(1);
    const run = opts.onRun.mock.calls[0][0];
    expect(run).toMatchObject({ projects: 2, checkouts: 2, mrs: 1, tasks: { ci: 1, comments: 0, conflict: 0 }, eventCount: 2, errorCount: 1 });
    expect(run.events).toHaveLength(2);
    expect(run.errors).toEqual(['B · b: review check unavailable (HTTP 502)']);
    expect(run.durationMs).toBeGreaterThanOrEqual(0);
  });

  it('retains the last known failure on network errors and clears it after recovery', async () => {
    const { opts, monitor } = fixture();
    opts.listPipelines.mockResolvedValue({ pipelines: [failure] });
    await monitor.tick();
    opts.listPipelines.mockRejectedValue(new Error('offline'));
    await monitor.tick();
    const result = opts.onStatus.mock.calls.filter(([p]) => p.id === 'a').at(-1)[1];
    expect(result.failures).toHaveLength(1);
    expect(result.errors).toHaveLength(1);
    opts.listPipelines.mockResolvedValue({ pipelines: [{ ...failure, status: 'success' }] });
    await monitor.tick();
    expect(opts.onStatus.mock.calls.filter(([p]) => p.id === 'a').at(-1)[1].failures).toEqual([]);
  });

  it('skips overlapping polls and stops the five-minute timer', async () => {
    vi.useFakeTimers();
    const { opts, monitor } = fixture();
    let release;
    opts.getReviewActivity.mockReturnValue(new Promise((resolve) => { release = resolve; }));
    monitor.start();
    await vi.advanceTimersByTimeAsync(MONITOR_INTERVAL * 2);
    expect(opts.getReviewActivity).toHaveBeenCalledTimes(2);
    monitor.stop();
    release({ status: 'no-pr', reviews: [] });
    await vi.advanceTimersByTimeAsync(MONITOR_INTERVAL);
    expect(opts.onStatus).not.toHaveBeenCalled();
    expect(opts.notify).not.toHaveBeenCalled();
  });

  it('polls again at five minutes without a renderer or active agent', async () => {
    vi.useFakeTimers();
    const { opts, monitor } = fixture();
    monitor.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(opts.onStatus).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(MONITOR_INTERVAL - 1);
    expect(opts.onStatus).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(opts.onStatus).toHaveBeenCalledTimes(4);
    monitor.stop();
  });

  it('does not publish results for a checkout that switched branch during the request', async () => {
    const { opts } = fixture();
    opts.getBranch = vi.fn().mockResolvedValueOnce('a').mockResolvedValueOnce('b').mockResolvedValue('changed');
    opts.listPipelines.mockResolvedValue({ pipelines: [failure] });
    await createWorktreeMonitor(opts).tick();
    expect(opts.notify).not.toHaveBeenCalled();
  });

  it('selects the latest run per GitHub workflow, not an old failed run', () => {
    const runs = [
      { id: 2, provider: 'github', workflowId: 1 },
      { id: 3, provider: 'github', workflowId: 1 },
      { id: 1, provider: 'github', workflowId: 2 },
    ];
    expect(latestPipelines(runs).map((p) => p.id)).toEqual([3, 1]);
  });
});
