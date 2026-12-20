import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { state } from '../../entities/session/session.js';
import { generateBriefing, loadBriefing, loadReview, loadSemanticReview, narrateBriefingVideo, openBriefingVideo, reviewStore, setBriefingLanguage, setBriefingVariant } from './model.svelte.js';

function reviewPayload(branch, path) {
  return {
    meta: {
      num: `!${branch}`,
      branch,
      base: 'main',
      pr: { provider: 'gitlab', host: 'gitlab.example.com', iid: branch },
    },
    files: [{ id: path }],
    diffs: { [path]: [{ t: 'add', n: 1, c: `export const branch = '${branch}';` }] },
    repos: [],
  };
}

function cachedReview(branch, path) {
  return {
    status: 'ok',
    ...reviewPayload(branch, path),
    threads: [],
    prs: [],
  };
}

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

beforeEach(() => {
  state.projects = [
    { id: 'worktree-a', dir: '/repo/worktree-a' },
    { id: 'worktree-b', dir: '/repo/worktree-b' },
  ];
  state.activeId = 'worktree-a';
  reviewStore.status = 'ok';
  reviewStore.dir = '/repo/worktree-b';
  reviewStore.semanticSourceKey = '';
  reviewStore.semanticReview = null;
  reviewStore.semanticLoading = false;
  reviewStore.semanticError = '';
  reviewStore.briefing = null;
  reviewStore.briefingTarget = null;
  reviewStore.briefingSourceKey = '';
  reviewStore.briefingLoading = false;
  reviewStore.briefingNarrating = false;
  reviewStore.briefingError = '';
  reviewStore.briefingEmpty = '';
  reviewStore.briefingLanguage = 'en';
  reviewStore.briefingVariant = 'technical';
});

afterEach(() => {
  reviewStore.dir = null;
  delete globalThis.deck;
  state.projects = [];
  state.activeId = null;
});

describe('semantic review worktree isolation', () => {
  it('can request a local branch briefing before a merge request exists', async () => {
    reviewStore.status = 'no-pr';
    reviewStore.files = [];
    globalThis.deck = { reviewBriefing: vi.fn().mockResolvedValue({ phase: 'empty', target: { branch: 'feature', base: 'main' }, message: 'No differences between this branch and main.' }) };
    await loadBriefing({ dir: '/repo/worktree-b' });
    expect(globalThis.deck.reviewBriefing).toHaveBeenCalledWith('worktree-b', expect.objectContaining({ source: null, generate: false }));
    expect(reviewStore.briefingTarget).toMatchObject({ branch: 'feature', base: 'main' });
    expect(reviewStore.briefingEmpty).toBe('No differences between this branch and main.');
    await generateBriefing();
    expect(globalThis.deck.reviewBriefing).toHaveBeenLastCalledWith('worktree-b', expect.objectContaining({ source: null, generate: true }));
  });

  it('loads each language separately without auto-generating and keeps the preference', async () => {
    reviewStore.status = 'no-pr';
    reviewStore.files = [];
    const reviewBriefing = vi.fn((_id, opts) => Promise.resolve({ phase: 'ready', briefing: { title: opts.language } }));
    globalThis.deck = { reviewBriefing };
    await loadBriefing({ dir: '/repo/worktree-b' });
    await setBriefingLanguage('uk');
    expect(reviewStore.briefing?.briefing?.title).toBe('uk');
    expect(reviewBriefing).toHaveBeenLastCalledWith('worktree-b', expect.objectContaining({ language: 'uk', generate: false }));
    expect(localStorage.getItem('deck.briefing.language')).toBe('uk');
    await generateBriefing();
    expect(reviewBriefing).toHaveBeenLastCalledWith('worktree-b', expect.objectContaining({ language: 'uk', generate: true }));
    await setBriefingLanguage('ru');
    expect(reviewStore.briefing?.briefing?.title).toBe('ru');
  });

  it('switches independently between saved technical and user-journey reports', async () => {
    reviewStore.status = 'no-pr';
    reviewStore.files = [];
    const reviewBriefing = vi.fn((_id, opts) => Promise.resolve({ phase: 'ready', briefing: { title: opts.variant } }));
    globalThis.deck = { reviewBriefing };
    await loadBriefing({ dir: '/repo/worktree-b' });
    await setBriefingVariant('user-journey');
    expect(reviewStore.briefing?.briefing?.title).toBe('user-journey');
    expect(reviewBriefing).toHaveBeenLastCalledWith('worktree-b', expect.objectContaining({ variant: 'user-journey', generate: false }));
    expect(localStorage.getItem('deck.briefing.variant')).toBe('user-journey');
    await generateBriefing();
    expect(reviewBriefing).toHaveBeenLastCalledWith('worktree-b', expect.objectContaining({ variant: 'user-journey', generate: true }));
    await setBriefingVariant('technical');
    expect(reviewStore.briefing?.briefing?.title).toBe('technical');
  });

  it('does not replace the selected variant with a late response from the other variant', async () => {
    reviewStore.status = 'no-pr';
    reviewStore.files = [];
    const technical = deferred();
    globalThis.deck = { reviewBriefing: vi.fn((_id, opts) => opts.variant === 'technical'
      ? technical.promise
      : Promise.resolve({ phase: 'ready', briefing: { title: 'User journey' } })) };
    const oldRequest = loadBriefing({ dir: '/repo/worktree-b' });
    await setBriefingVariant('user-journey');
    technical.resolve({ phase: 'ready', briefing: { title: 'Technical' } });
    await oldRequest;
    expect(reviewStore.briefing?.briefing?.title).toBe('User journey');
  });

  it('opens a staged briefing video and reports a player error', async () => {
    const reviewOpenBriefingVideo = vi.fn().mockResolvedValue({ error: 'Player could not open video' });
    globalThis.deck = { reviewOpenBriefingVideo };
    reviewStore.briefing = { videoAvailable: true, video: '/hidden/review.mp4' };
    await openBriefingVideo();
    expect(reviewOpenBriefingVideo).toHaveBeenCalledWith('/hidden/review.mp4');
    expect(reviewStore.briefingError).toBe('Player could not open video');
  });

  it('can add voice to a saved briefing without rerunning the agent', async () => {
    reviewStore.status = 'no-pr';
    reviewStore.files = [];
    globalThis.deck = { reviewBriefing: vi.fn().mockResolvedValue({ phase: 'ready', videoNarration: 'piper-local-v1', briefing: { title: 'Saved report' } }) };
    await narrateBriefingVideo();
    expect(globalThis.deck.reviewBriefing).toHaveBeenCalledWith('worktree-b', expect.objectContaining({ narrate: true, generate: false, refresh: false }));
    expect(reviewStore.briefing?.videoNarration).toBe('piper-local-v1');
    expect(reviewStore.briefingNarrating).toBe(false);
  });

  it('only generates a briefing on request and ignores an older MR response', async () => {
    const old = deferred();
    const reviewBriefing = vi.fn((_id, opts) => opts.source.meta.branch === 'branch-a'
      ? old.promise
      : Promise.resolve({ phase: 'ready', briefing: { title: 'Branch B' } }));
    globalThis.deck = { reviewBriefing };
    const loadingA = loadBriefing({ dir: '/repo/worktree-b', review: reviewPayload('branch-a', 'src/a.ts') });
    await loadBriefing({ dir: '/repo/worktree-b', review: reviewPayload('branch-b', 'src/b.ts') });
    old.resolve({ phase: 'ready', briefing: { title: 'Branch A' } });
    await loadingA;
    expect(reviewStore.briefing?.briefing?.title).toBe('Branch B');
    expect(reviewBriefing).toHaveBeenCalledTimes(2);
    expect(reviewBriefing.mock.calls.every(([, opts]) => opts.generate === false)).toBe(true);

    reviewStore.meta = reviewPayload('branch-b', 'src/b.ts').meta;
    reviewStore.files = reviewPayload('branch-b', 'src/b.ts').files;
    reviewStore.diffs = reviewPayload('branch-b', 'src/b.ts').diffs;
    await generateBriefing();
    expect(reviewBriefing).toHaveBeenLastCalledWith('worktree-b', expect.objectContaining({ generate: true, refresh: false }));
  });
  it('uses the project matching the loaded review directory, not a stale active project', async () => {
    const semanticDiff = vi.fn().mockResolvedValue({
      phase: 'ready',
      review: { version: 3, overview: 'Worktree B', files: [{ path: 'src/b.ts', summary: 'B' }] },
      engine: 'codex',
    });
    globalThis.deck = { semanticDiff };

    await loadSemanticReview({
      dir: '/repo/worktree-b',
      review: reviewPayload('branch-b', 'src/b.ts'),
    });

    expect(semanticDiff).toHaveBeenCalledTimes(1);
    expect(semanticDiff).toHaveBeenCalledWith('worktree-b', expect.objectContaining({
      refresh: false,
      source: expect.objectContaining({
        checkoutDir: '/repo/worktree-b',
        meta: expect.objectContaining({ branch: 'branch-b' }),
      }),
    }));
    expect(reviewStore.semanticReview?.overview).toBe('Worktree B');
  });

  it('drops a late disk-cache response from the worktree that was left', async () => {
    const cacheA = deferred();
    const cacheB = deferred();
    globalThis.deck = {
      forgeReviewCache: vi.fn((dir) => dir.endsWith('worktree-a') ? cacheA.promise : cacheB.promise),
      forgeReviews: vi.fn(),
      semanticDiff: vi.fn().mockResolvedValue({ phase: 'empty' }),
    };

    const loadingA = loadReview('/repo/worktree-a');
    const loadingB = loadReview('/repo/worktree-b');
    cacheA.resolve(cachedReview('branch-a', 'src/a.ts'));
    await loadingA;

    expect(reviewStore.dir).toBe('/repo/worktree-b');
    expect(reviewStore.meta?.branch).not.toBe('branch-a');

    cacheB.resolve(cachedReview('branch-b', 'src/b.ts'));
    await loadingB;
    expect(reviewStore.dir).toBe('/repo/worktree-b');
    expect(reviewStore.meta?.branch).toBe('branch-b');
  });

  it('loads an explicitly selected MR without replacing the worktree default cache', async () => {
    state.projects = [
      { id: 'cache-a', dir: '/repo/cache-a' },
      { id: 'cache-b', dir: '/repo/cache-b' },
    ];
    const semanticDiff = vi.fn().mockResolvedValue({ phase: 'empty' });
    const forgeReviewCache = vi.fn((dir, sel) => {
      if (dir.endsWith('cache-b')) return Promise.resolve(cachedReview('branch-b', 'src/b.ts'));
      if (sel?.iid === 999) return Promise.resolve(cachedReview('manual-branch', 'src/manual.ts'));
      return Promise.resolve(cachedReview('branch-a', 'src/a.ts'));
    });
    globalThis.deck = { forgeReviewCache, forgeReviews: vi.fn(), semanticDiff };

    await loadReview('/repo/cache-a');
    expect(reviewStore.meta.branch).toBe('branch-a');

    await loadReview('/repo/cache-a', { iid: 999 });
    expect(reviewStore.meta.branch).toBe('manual-branch');

    await loadReview('/repo/cache-b');
    await loadReview('/repo/cache-a');
    expect(reviewStore.meta.branch).toBe('branch-a');
    expect(forgeReviewCache).toHaveBeenCalledTimes(3);
  });

  it('does not let a late default refresh jump back over an explicit selection', async () => {
    const defaultResponse = deferred();
    globalThis.deck = {
      forgeReviewCache: vi.fn().mockResolvedValue(null),
      forgeReviews: vi.fn((_dir, sel) => sel?.iid === 999
        ? Promise.resolve(cachedReview('manual-branch', 'src/manual.ts'))
        : defaultResponse.promise),
      semanticDiff: vi.fn().mockResolvedValue({ phase: 'empty' }),
    };

    const loadingDefault = loadReview('/repo/worktree-a');
    await Promise.resolve();
    await Promise.resolve();
    await loadReview('/repo/worktree-a', { iid: 999 });
    expect(reviewStore.meta.branch).toBe('manual-branch');

    defaultResponse.resolve(cachedReview('branch-a', 'src/a.ts'));
    await loadingDefault;
    expect(reviewStore.meta.branch).toBe('manual-branch');
  });

  it('does not let a repeated default load replace an in-flight explicit selection', async () => {
    state.projects = [{ id: 'repeat-a', dir: '/repo/repeat-a' }];
    const manualResponse = deferred();
    const forgeReviewCache = vi.fn((_dir, sel) => Promise.resolve(
      sel?.iid === 999 ? null : cachedReview('branch-a', 'src/a.ts'),
    ));
    const forgeReviews = vi.fn((_dir, sel) => sel?.iid === 999
      ? manualResponse.promise
      : Promise.resolve(cachedReview('branch-a', 'src/a.ts')));
    globalThis.deck = {
      forgeReviewCache,
      forgeReviews,
      semanticDiff: vi.fn().mockResolvedValue({ phase: 'empty' }),
    };

    await loadReview('/repo/repeat-a');
    const loadingManual = loadReview('/repo/repeat-a', { iid: 999 });
    await Promise.resolve();
    await Promise.resolve();

    expect(reviewStore.status).toBe('ok');
    expect(reviewStore.meta.branch).toBe('branch-a');
    expect(reviewStore.refreshing).toBe(true);
    await loadReview('/repo/repeat-a');

    manualResponse.resolve(cachedReview('manual-branch', 'src/manual.ts'));
    await loadingManual;
    expect(reviewStore.meta.branch).toBe('manual-branch');
    expect(forgeReviews).toHaveBeenCalledTimes(1);
  });
});
