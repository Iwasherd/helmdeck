import { execFile } from 'node:child_process';
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { basename, join, resolve, sep } from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const GIT_TIMEOUT_MS = 120_000;

async function runGit(dir, args) {
  const result = await exec('git', ['-C', dir, ...args], {
    maxBuffer: 20_000_000,
    timeout: GIT_TIMEOUT_MS,
  });
  return `${result.stdout || ''}${result.stderr || ''}`.trim();
}

async function runGitOptional(dir, args) {
  try { return await runGit(dir, args); } catch { return ''; }
}

function isCheckout(dir) {
  try { return existsSync(join(dir, '.git')); } catch { return false; }
}

function discoverProjectRepos(dir) {
  if (!dir) return [];
  const root = resolve(dir);
  if (isCheckout(root)) return [root];
  try {
    return readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
      .map((entry) => join(root, entry.name))
      .filter(isCheckout)
      .sort();
  } catch {
    return [];
  }
}

export async function discoverProjectCheckouts(dir) {
  // A Helmdeck project represents its own checkout. Expanding `git worktree list` here makes
  // every saved worktree inherit the dirty/MR state of all its siblings.
  return discoverProjectRepos(dir);
}

function compactError(error) {
  return String(error?.stderr || error?.stdout || error?.message || error || 'Git operation failed')
    .trim()
    .split('\n')
    .slice(-4)
    .join('\n')
    .slice(0, 1200);
}

export function buildRebaseConflictPrompt({ branch, target, conflicts, round }) {
  return [
    `A git rebase of branch "${branch}" onto "${target}" is paused on conflict round ${round}.`,
    'Resolve the conflicts in these files:',
    ...conflicts.map((file) => `- ${file}`),
    '',
    'Inspect enough surrounding code to preserve the intent of both the rebased commit and the target branch.',
    'Edit only the listed conflict files. Remove every conflict marker and leave complete, syntactically coherent files.',
    'Do not run git add, git commit, git rebase, git checkout, git reset, or git abort. Helmdeck validates, stages, and continues the rebase itself.',
    'Do not ask questions. Make the best conservative resolution and stop after the files are resolved.',
  ].join('\n');
}

async function hasRebaseInProgress(dir) {
  const paths = await Promise.all([
    runGitOptional(dir, ['rev-parse', '--path-format=absolute', '--git-path', 'rebase-merge']),
    runGitOptional(dir, ['rev-parse', '--path-format=absolute', '--git-path', 'rebase-apply']),
  ]);
  return paths.some((path) => path && existsSync(path));
}

export function createFetchCoordinator() {
  const fetches = new Map();
  return async function fetchOnce(dir, remote) {
    const commonDir = await runGitOptional(dir, ['rev-parse', '--path-format=absolute', '--git-common-dir']) || dir;
    const key = `${commonDir}\n${remote}`;
    if (!fetches.has(key)) {
      fetches.set(key, runGit(dir, ['fetch', '--prune', remote]).catch((error) => {
        fetches.delete(key);
        throw error;
      }));
    }
    return fetches.get(key);
  };
}

export function createCheckoutSyncCoordinator(fetchOnce = createFetchCoordinator()) {
  const syncs = new Map();
  return function syncOnce(dir, options = {}) {
    const key = resolve(dir);
    if (!syncs.has(key)) syncs.set(key, syncCheckout(key, { ...options, fetchOnce }));
    return syncs.get(key);
  };
}

export function createStartupSyncGuard() {
  const agentCheckouts = new Set();
  const updates = new Map();
  const overlaps = (a, b) => a === b || a.startsWith(b + sep) || b.startsWith(a + sep);
  return {
    async beforeAgentStart(dir) {
      const checkout = resolve(dir);
      // Claim synchronously so a fetch finishing during agent startup cannot begin a rebase.
      // Claims last for this startup scan, including sessions opened before the scan starts.
      agentCheckouts.add(checkout);
      await Promise.allSettled([...updates]
        .filter(([path]) => overlaps(path, checkout))
        .map(([, pending]) => pending));
    },
    async withCheckoutUpdate(dir, update) {
      const checkout = resolve(dir);
      if ([...agentCheckouts].some((path) => overlaps(path, checkout))) return null;
      const pending = Promise.resolve().then(update);
      updates.set(checkout, pending);
      try { return await pending; }
      finally { updates.delete(checkout); }
    },
  };
}

async function unresolvedFiles(dir) {
  const output = await runGitOptional(dir, ['diff', '--name-only', '--diff-filter=U', '-z']);
  return output.split('\0').map((item) => item.trim()).filter(Boolean);
}

async function gitPathList(dir, args) {
  const output = await runGitOptional(dir, [...args, '-z']);
  return output.split('\0').map((item) => item.trim()).filter(Boolean);
}

async function indexStateOutsideConflicts(dir, conflicts) {
  const blocked = new Set(conflicts);
  const output = await runGitOptional(dir, ['ls-files', '--stage', '-z']);
  return output.split('\0')
    .filter(Boolean)
    .filter((line) => !blocked.has(line.slice(line.indexOf('\t') + 1)))
    .sort()
    .join('\0');
}

function removeNewUntrackedFiles(dir, files) {
  const root = resolve(dir);
  for (const file of files) {
    const path = resolve(root, file);
    if (path !== root && path.startsWith(root + sep)) rmSync(path, { recursive: true, force: true });
  }
}

async function abortRebase(dir) {
  try { await runGit(dir, ['rebase', '--abort']); } catch { /* only abort the rebase started here */ }
}

export async function syncCheckout(dir, {
  fetchOnce = createFetchCoordinator(),
  resolveConflict,
  maxConflictRounds = 10,
  withCheckoutUpdate = (_dir, update) => update(),
} = {}) {
  const branch = await runGitOptional(dir, ['symbolic-ref', '--quiet', '--short', 'HEAD']);
  const remotes = (await runGitOptional(dir, ['remote'])).split('\n').map((item) => item.trim()).filter(Boolean);
  if (!remotes.length) return { dir, branch, status: 'no-remote' };

  const upstream = await runGitOptional(dir, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}']);
  const upstreamRemote = upstream.includes('/') ? upstream.slice(0, upstream.indexOf('/')) : '';
  const remote = remotes.includes(upstreamRemote) ? upstreamRemote : remotes.includes('origin') ? 'origin' : remotes[0];
  try {
    await fetchOnce(dir, remote);
  } catch (error) {
    return { dir, branch, remote, status: 'error', stage: 'fetch', error: compactError(error) };
  }

  return await withCheckoutUpdate(dir, () => updateCheckout(dir, { remote, resolveConflict, maxConflictRounds }))
    ?? { dir, branch, remote, status: 'deferred', reason: 'agent-active' };
}

async function updateCheckout(dir, { remote, resolveConflict, maxConflictRounds }) {
  // Fetch can take minutes; read the branch again after acquiring the checkout guard.
  const branch = await runGitOptional(dir, ['symbolic-ref', '--quiet', '--short', 'HEAD']);
  const upstream = await runGitOptional(dir, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}']);

  if (!branch) return { dir, branch: 'HEAD', remote, status: 'detached' };
  if (await hasRebaseInProgress(dir)) {
    return { dir, branch, remote, status: 'blocked', reason: 'rebase-in-progress' };
  }

  const dirty = await runGitOptional(dir, ['status', '--porcelain']);
  if (dirty) return { dir, branch, remote, status: 'blocked', reason: 'dirty' };

  let target = upstream;
  if (!target) {
    const candidate = `${remote}/${branch}`;
    const exists = await runGitOptional(dir, ['show-ref', '--verify', `refs/remotes/${candidate}`]);
    if (exists) target = candidate;
  }
  if (!target) return { dir, branch, remote, status: 'no-upstream' };

  const before = await runGitOptional(dir, ['rev-parse', 'HEAD']);
  let conflictRounds = 0;
  let lastConflicts = [];
  try {
    await runGit(dir, ['rebase', target]);
  } catch (error) {
    let rebaseError = error;
    while (conflictRounds < maxConflictRounds) {
      const conflicts = await unresolvedFiles(dir);
      lastConflicts = conflicts;
      if (!conflicts.length || typeof resolveConflict !== 'function') break;
      conflictRounds += 1;
      try {
        const indexBefore = await indexStateOutsideConflicts(dir, conflicts);
        const untrackedBefore = new Set(await gitPathList(dir, ['ls-files', '--others', '--exclude-standard']));
        await resolveConflict({ dir, branch, remote, target, conflicts, round: conflictRounds });
        const newUntracked = (await gitPathList(dir, ['ls-files', '--others', '--exclude-standard']))
          .filter((file) => !untrackedBefore.has(file));
        if (newUntracked.length) {
          removeNewUntrackedFiles(dir, newUntracked);
          throw new Error(`Resolver created files outside the conflict set: ${newUntracked.join(', ')}`);
        }
        const unauthorized = (await gitPathList(dir, ['diff', '--name-only']))
          .filter((file) => !conflicts.includes(file));
        if (unauthorized.length) throw new Error(`Resolver edited non-conflict files: ${unauthorized.join(', ')}`);
        if (await indexStateOutsideConflicts(dir, conflicts) !== indexBefore) {
          throw new Error('Resolver changed the staged state outside the conflict set');
        }
        const remaining = await unresolvedFiles(dir);
        if (!remaining.length) throw new Error('Resolver staged or removed conflicts unexpectedly');
        const missing = conflicts.filter((file) => !remaining.includes(file));
        if (missing.length) throw new Error(`Resolver changed conflict state unexpectedly: ${missing.join(', ')}`);
        await runGit(dir, ['diff', '--check', '--', ...conflicts]);
        await runGit(dir, ['add', '--', ...conflicts]);
        if ((await unresolvedFiles(dir)).length) throw new Error('Unmerged files remain after staging');
        try {
          await runGit(dir, ['-c', 'core.editor=true', 'rebase', '--continue']);
          rebaseError = null;
          break;
        } catch (continueError) {
          rebaseError = continueError;
          if (!(await unresolvedFiles(dir)).length) break;
        }
      } catch (resolverError) {
        rebaseError = resolverError;
        break;
      }
    }
    if (rebaseError) {
      const unresolved = await unresolvedFiles(dir);
      if (unresolved.length) lastConflicts = unresolved;
      await abortRebase(dir);
      return {
        dir, branch, remote, target, status: 'conflict', conflicts: lastConflicts,
        conflictRounds, error: compactError(rebaseError),
      };
    }
  }
  const after = await runGitOptional(dir, ['rev-parse', 'HEAD']);
  return {
    dir, branch, remote, target,
    status: before && after && before !== after ? 'updated' : 'up-to-date',
    before, after, conflictRounds,
  };
}

export async function syncProjectDirectory(dir, {
  fetchOnce = createFetchCoordinator(),
  syncOnce,
  resolveConflict,
  withCheckoutUpdate,
  checkouts: suppliedCheckouts,
} = {}) {
  const checkouts = suppliedCheckouts || await discoverProjectCheckouts(dir);
  if (!checkouts.length) return { status: 'not-git', checkouts: [] };
  const results = [];
  for (const checkout of checkouts) {
    results.push(await (syncOnce
      ? syncOnce(checkout, { resolveConflict, withCheckoutUpdate })
      : syncCheckout(checkout, { fetchOnce, resolveConflict, withCheckoutUpdate })));
  }
  const statuses = new Set(results.map((result) => result.status));
  const status = statuses.has('conflict') || statuses.has('error')
    ? 'error'
    : statuses.has('blocked')
      ? 'blocked'
      : statuses.has('deferred')
        ? 'deferred'
        : statuses.has('updated')
          ? 'updated'
          : 'up-to-date';
  return { status, checkouts: results };
}

async function getCheckoutsReviewActivity(checkouts, getReviewActivity) {
  if (!checkouts.length) return { status: 'no-pr', reviews: [], errors: [] };
  const results = await Promise.all(checkouts.map(async (dir) => {
    try { return { dir, activity: await getReviewActivity(dir) }; }
    catch (error) { return { dir, activity: { status: 'error', reviews: [], errors: [compactError(error)] } }; }
  }));
  const multiple = results.length > 1;
  const reviews = results.flatMap(({ dir, activity }) => (activity.reviews || []).map((review) => ({
    ...review,
    label: review.label || (multiple ? basename(dir) : ''),
  })));
  const errors = results.flatMap(({ activity }) => activity.errors || []);
  const needsAuth = results.some(({ activity }) => activity.status === 'no-auth');
  return {
    status: reviews.length ? 'ok' : errors.length ? 'error' : needsAuth ? 'no-auth' : 'no-pr',
    reviews,
    errors,
  };
}

export function summarizeReviewActivity(activity, seenAt = 0) {
  const reviews = Array.isArray(activity?.reviews) ? activity.reviews : [];
  const hasSeen = seenAt != null && Number.isFinite(Number(seenAt));
  const seen = hasSeen ? Number(seenAt) : 0;
  let newComments = 0;
  let unresolvedThreads = 0;
  let latestCommentAt = 0;
  for (const review of reviews) {
    unresolvedThreads += Number(review.unresolvedThreads) || 0;
    for (const item of review.comments || []) {
      const timestamp = Date.parse(item.createdAt) || 0;
      latestCommentAt = Math.max(latestCommentAt, timestamp);
      if (hasSeen && timestamp > seen) newComments += 1;
    }
  }
  return {
    status: activity?.status || 'no-pr',
    openReviews: reviews.length,
    newComments,
    unresolvedThreads,
    latestCommentAt,
    items: reviews.map((review) => ({
      provider: review.provider,
      num: review.num,
      title: review.title,
      url: review.url,
      branch: review.branch,
      label: review.label || '',
    })),
    errors: Array.isArray(activity?.errors) ? activity.errors : [],
  };
}

export async function scanProjectStartup(project, {
  fetchOnce = createFetchCoordinator(),
  syncOnce,
  resolveConflict,
  withCheckoutUpdate,
  getReviewActivity = async () => ({ status: 'no-pr', reviews: [] }),
  reviewSeenAt = 0,
} = {}) {
  const checkouts = await discoverProjectCheckouts(project.dir);
  const [gitResult, reviewResult] = await Promise.allSettled([
    syncProjectDirectory(project.dir, { fetchOnce, syncOnce, checkouts, resolveConflict, withCheckoutUpdate }),
    getCheckoutsReviewActivity(checkouts, getReviewActivity),
  ]);
  const git = gitResult.status === 'fulfilled'
    ? gitResult.value
    : { status: 'error', checkouts: [], error: compactError(gitResult.reason) };
  const review = reviewResult.status === 'fulfilled'
    ? summarizeReviewActivity(reviewResult.value, reviewSeenAt)
    : summarizeReviewActivity({ status: 'error', reviews: [], errors: [compactError(reviewResult.reason)] }, reviewSeenAt);
  return { phase: 'ready', git, review, checkedAt: Date.now() };
}

export async function scanProjectsStartup(projects, options = {}) {
  const queue = [...(projects || [])];
  const concurrency = Math.max(1, Math.min(Number(options.concurrency) || 2, 4));
  const fetchOnce = options.fetchOnce || createFetchCoordinator();
  const syncOnce = options.syncOnce || createCheckoutSyncCoordinator(fetchOnce);
  const worker = async () => {
    while (queue.length) {
      const project = queue.shift();
      options.onStatus?.(project, { phase: 'scanning', git: null, review: null, checkedAt: 0 });
      const status = await scanProjectStartup(project, {
        fetchOnce,
        syncOnce,
        withCheckoutUpdate: options.withCheckoutUpdate,
        resolveConflict: options.resolveConflict
          ? (conflict) => options.resolveConflict(project, conflict)
          : undefined,
        getReviewActivity: options.getReviewActivity,
        reviewSeenAt: options.reviewSeenAt ? options.reviewSeenAt(project) : 0,
      });
      options.onStatus?.(project, status);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, queue.length || 1) }, () => worker()));
}
