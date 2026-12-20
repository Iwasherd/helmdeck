import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createStartupSyncGuard,
  discoverProjectCheckouts,
  scanProjectsStartup,
  summarizeReviewActivity,
  syncCheckout,
} from './project-startup-scan.js';

const dirs = [];
const git = (dir, args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim();

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'deck-startup-scan-'));
  dirs.push(root);
  const remote = join(root, 'remote.git');
  const seed = join(root, 'seed');
  const local = join(root, 'local');
  mkdirSync(seed);
  execFileSync('git', ['init', '--bare', '--initial-branch=main', remote]);
  git(seed, ['init', '-b', 'main']);
  git(seed, ['config', 'user.email', 'deck@example.test']);
  git(seed, ['config', 'user.name', 'Helmdeck Test']);
  writeFileSync(join(seed, 'version.txt'), 'one\n');
  git(seed, ['add', 'version.txt']);
  git(seed, ['commit', '-m', 'initial']);
  git(seed, ['remote', 'add', 'origin', remote]);
  git(seed, ['push', '-u', 'origin', 'main']);
  execFileSync('git', ['clone', remote, local]);
  git(local, ['config', 'user.email', 'deck@example.test']);
  git(local, ['config', 'user.name', 'Helmdeck Test']);
  return { root, remote, seed, local };
}

function pushVersion(seed, value) {
  writeFileSync(join(seed, 'version.txt'), `${value}\n`);
  git(seed, ['add', 'version.txt']);
  git(seed, ['commit', '-m', `version ${value}`]);
  git(seed, ['push']);
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('startup project git sync', () => {
  it('lets an agent start during fetch and review requests, while fetching new refs without rebasing its checkout', async () => {
    const { seed, local } = fixture();
    const before = git(local, ['rev-parse', 'HEAD']);
    pushVersion(seed, 'two');
    git(seed, ['push', 'origin', 'HEAD:refs/heads/new-feature']);
    const guard = createStartupSyncGuard();
    const fetchStarted = deferred();
    const releaseFetch = deferred();
    const releaseReview = deferred();
    const fetchFinished = deferred();
    const statuses = [];
    const scan = scanProjectsStartup([{ id: 'p1', dir: local }], {
      withCheckoutUpdate: guard.withCheckoutUpdate,
      fetchOnce: async (dir, remote) => {
        fetchStarted.resolve();
        await releaseFetch.promise;
        git(dir, ['fetch', '--prune', remote]);
        fetchFinished.resolve();
      },
      getReviewActivity: () => releaseReview.promise,
      onStatus: (_project, status) => statuses.push(status),
    });
    try {
      await fetchStarted.promise;
      await guard.beforeAgentStart(local);
      expect(statuses.at(-1).phase).toBe('scanning');
      releaseFetch.resolve();
      await fetchFinished.promise;
      await guard.beforeAgentStart(local);
      expect(statuses.at(-1).phase).toBe('scanning');
    } finally {
      releaseFetch.resolve();
      releaseReview.resolve({ status: 'ok', reviews: [{ num: '!42', comments: [] }] });
      await scan;
    }
    expect(statuses.at(-1)).toMatchObject({
      phase: 'ready',
      git: { status: 'deferred', checkouts: [{ status: 'deferred', reason: 'agent-active' }] },
      review: { openReviews: 1 },
    });
    expect(git(local, ['rev-parse', 'origin/new-feature'])).toBe(git(seed, ['rev-parse', 'HEAD']));
    expect(git(local, ['rev-parse', 'HEAD'])).toBe(before);
    expect(readFileSync(join(local, 'version.txt'), 'utf8')).toBe('one\n');
  });

  it('fetches and rebases a clean checkout onto its upstream', async () => {
    const { seed, local } = fixture();
    pushVersion(seed, 'two');

    const result = await syncCheckout(local, { withCheckoutUpdate: createStartupSyncGuard().withCheckoutUpdate });

    expect(result).toMatchObject({ branch: 'main', target: 'origin/main', status: 'updated' });
    expect(readFileSync(join(local, 'version.txt'), 'utf8')).toBe('two\n');
  });

  it('fetches but leaves a dirty checkout unchanged', async () => {
    const { seed, local } = fixture();
    writeFileSync(join(local, 'version.txt'), 'local edit\n');
    pushVersion(seed, 'remote edit');

    const result = await syncCheckout(local);

    expect(result).toMatchObject({ branch: 'main', status: 'blocked', reason: 'dirty' });
    expect(readFileSync(join(local, 'version.txt'), 'utf8')).toBe('local edit\n');
    expect(git(local, ['rev-parse', 'origin/main'])).toBe(git(seed, ['rev-parse', 'HEAD']));
  });

  it('uses the resolver to finish a conflicting rebase', async () => {
    const { seed, local } = fixture();
    git(local, ['switch', '-c', 'feature']);
    writeFileSync(join(local, 'version.txt'), 'local change\n');
    git(local, ['add', 'version.txt']);
    git(local, ['commit', '-m', 'local change']);
    git(local, ['branch', '--set-upstream-to=origin/main']);
    pushVersion(seed, 'remote change');
    const calls = [];

    const result = await syncCheckout(local, {
      resolveConflict: async (conflict) => {
        calls.push(conflict);
        writeFileSync(join(local, 'version.txt'), 'resolved change\n');
      },
    });

    expect(result).toMatchObject({ branch: 'feature', status: 'updated', conflictRounds: 1 });
    expect(calls).toHaveLength(1);
    expect(calls[0].conflicts).toEqual(['version.txt']);
    expect(readFileSync(join(local, 'version.txt'), 'utf8')).toBe('resolved change\n');
    expect(git(local, ['status', '--porcelain'])).toBe('');
  });

  it('aborts the rebase when no conflict resolver is available', async () => {
    const { seed, local } = fixture();
    git(local, ['switch', '-c', 'feature']);
    writeFileSync(join(local, 'version.txt'), 'local change\n');
    git(local, ['add', 'version.txt']);
    git(local, ['commit', '-m', 'local change']);
    git(local, ['branch', '--set-upstream-to=origin/main']);
    const before = git(local, ['rev-parse', 'HEAD']);
    pushVersion(seed, 'remote change');

    const result = await syncCheckout(local);

    expect(result).toMatchObject({ branch: 'feature', status: 'conflict', conflictRounds: 0 });
    expect(git(local, ['rev-parse', 'HEAD'])).toBe(before);
    expect(git(local, ['status', '--porcelain'])).toBe('');
  });

  it('discovers immediate repositories in a grouped project', async () => {
    const { root, local } = fixture();
    const grouped = join(root, 'grouped');
    mkdirSync(grouped);
    const nested = join(grouped, 'service');
    execFileSync('git', ['clone', join(root, 'remote.git'), nested]);
    expect(await discoverProjectCheckouts(grouped)).toEqual([nested]);
    expect(await discoverProjectCheckouts(local)).toEqual([local]);
  });

  it('keeps a saved worktree scoped to its own checkout', async () => {
    const { root, local } = fixture();
    const feature = join(root, 'feature-worktree');
    git(local, ['worktree', 'add', '-b', 'feature', feature]);

    expect(await discoverProjectCheckouts(local)).toEqual([local]);
  });
});

describe('startup checkout guard', () => {
  it('waits only for an already running update of the same checkout and releases on failure', async () => {
    const guard = createStartupSyncGuard();
    const release = deferred();
    const update = guard.withCheckoutUpdate('/repo/one', async () => {
      await release.promise;
      throw new Error('Rebase failed');
    });
    const failed = expect(update).rejects.toThrow('Rebase failed');
    let started = false;
    const agent = guard.beforeAgentStart('/repo/one').then(() => { started = true; });
    await guard.beforeAgentStart('/repo/two');
    expect(started).toBe(false);
    release.resolve();
    await failed;
    await agent;
    expect(started).toBe(true);
  });

  it.each([
    ['/repo', '/repo/service'],
    ['/repo/service', '/repo'],
    ['/repo/service', '/repo/service'],
  ])('protects overlapping checkouts when an agent starts in %s', async (agentDir, syncDir) => {
    const guard = createStartupSyncGuard();
    const update = vi.fn();
    await guard.beforeAgentStart(agentDir);
    expect(await guard.withCheckoutUpdate(syncDir, update)).toBeNull();
    expect(update).not.toHaveBeenCalled();
    await guard.withCheckoutUpdate('/repo-other', update);
    expect(update).toHaveBeenCalledTimes(1);
  });
});

describe('startup review summary', () => {
  it('counts only reviewer comments newer than the last viewed timestamp', () => {
    const seenAt = Date.parse('2026-08-01T10:00:00Z');
    const summary = summarizeReviewActivity({
      status: 'ok',
      reviews: [{
        provider: 'gitlab', num: '!42', title: 'Review me', branch: 'feature', unresolvedThreads: 2,
        comments: [
          { id: 'old', createdAt: '2026-08-01T09:00:00Z' },
          { id: 'new', createdAt: '2026-08-01T11:00:00Z' },
        ],
      }],
    }, seenAt);

    expect(summary).toMatchObject({ openReviews: 1, newComments: 1, unresolvedThreads: 2 });
    expect(summary.items[0]).toMatchObject({ num: '!42', branch: 'feature' });
  });

  it('uses the first scan as a baseline instead of reporting historical comments as new', () => {
    const summary = summarizeReviewActivity({
      status: 'ok',
      reviews: [{ comments: [{ id: 'existing', createdAt: '2026-08-01T11:00:00Z' }] }],
    }, null);

    expect(summary.newComments).toBe(0);
    expect(summary.latestCommentAt).toBe(Date.parse('2026-08-01T11:00:00Z'));
  });
});
