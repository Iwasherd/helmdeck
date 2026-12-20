import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { discoverProjectCheckouts, summarizeReviewActivity } from './project-startup-scan.js';

const exec = promisify(execFile);
export const MONITOR_INTERVAL = 5 * 60 * 1000;
async function branchOf(dir) {
  const { stdout } = await exec('git', ['-C', dir, 'symbolic-ref', '--quiet', '--short', 'HEAD'], { timeout: 10_000 });
  return stdout.trim();
}

export function latestPipelines(pipelines) {
  const latest = new Map();
  for (const p of [...pipelines].sort((a, b) => Number(b.id) - Number(a.id))) {
    const key = p.provider === 'github' ? (p.workflowId || p.workflow || p.title) : 'pipeline';
    if (!latest.has(key)) latest.set(key, p);
  }
  return [...latest.values()];
}

const NO_THREAD_ACTIONS = 'Do not reply on or resolve MR threads, merge, or change the MR draft or reviewer state without my confirmation.';

// Every task also keeps the branch green and current with its target, pushing the result.
function branchUpkeep(base) {
  return [
    'Keep the branch green and up to date:',
    '- Check the latest pipeline of this branch (forge_list_pipelines, forge_list_pipeline_jobs, forge_get_job_log). If it failed because of this branch, fix the cause, run the relevant tests or lint, commit following the repository commit rules, and push. If it failed on flaky infrastructure, retry it once with forge_retry_pipeline.',
    `- Fetch origin; if the branch is behind origin/${base}, rebase onto origin/${base}, resolve conflicts preserving the intent of both sides, run the relevant tests, and push with --force-with-lease (never a plain force-push).`,
    `- ${NO_THREAD_ACTIONS}`,
  ];
}

// A task for the chat that owns the checkout of an open MR: fix CI failures, discuss new
// review comments before changing code, and rebase away target conflicts.
export function buildMonitorTask(kind, { branch, pipeline, review, comments = [] }) {
  const mr = review ? `${review.num || 'MR'}${review.title ? ` "${review.title}"` : ''}${review.url ? ` (${review.url})` : ''}` : '';
  const base = review?.base || 'main';
  if (kind === 'ci') {
    return {
      kind,
      label: `⚙ MR monitor · CI failed: ${pipeline.title || `#${pipeline.id}`}`,
      prompt: [
        `CI pipeline ${pipeline.title || `#${pipeline.id}`} failed on branch ${branch}${mr ? ` of ${mr}` : ''}${pipeline.url ? `: ${pipeline.url}` : '.'}`,
        'Find and fix the cause in this checkout:',
        '- Inspect the failed jobs and their logs with the forge tools (forge_list_pipeline_jobs, forge_get_job_log).',
        '- Say whether the failure comes from this branch, the target branch, or flaky infrastructure, citing the log.',
        ...branchUpkeep(base),
        'Finish with what you changed, what you ran, what you pushed, and the new pipeline.',
      ].join('\n'),
    };
  }
  if (kind === 'comments') {
    const authors = [...new Set(comments.map((c) => c.author))].join(', ');
    return {
      kind,
      label: `⚙ MR monitor · ${comments.length} new review comment${comments.length === 1 ? '' : 's'} on ${review.num || 'MR'}`,
      prompt: [
        `New review comments on ${mr} on branch ${branch}, from ${authors}:`,
        ...comments.slice(0, 20).map((c) => `- ${c.author} at ${c.createdAt} (comment id ${c.id})`),
        'Start a discussion of the fix with me; do not change code for these comments yet:',
        '- Read the threads with forge_list_threads.',
        '- For each new comment: quote it briefly, explain what the reviewer asks, judge whether it is valid against the current code (cite path:line), and propose a concrete fix.',
        '- Then wait for my decision on the comments.',
        ...branchUpkeep(base),
      ].join('\n'),
    };
  }
  return {
    kind,
    label: `⚙ MR monitor · ${review.num || 'MR'} conflicts with ${review.base}`,
    prompt: [
      `${mr} on branch ${branch} has merge conflicts with its target ${base}.`,
      'Resolve them:',
      ...branchUpkeep(base),
      'Finish with the files you resolved and how, what you ran, and what you pushed.',
    ].join('\n'),
  };
}

function failureReason(settled) {
  if (settled.status === 'rejected') return String(settled.reason?.message || settled.reason || 'request failed').slice(0, 200);
  return String(settled.value?.errors?.[0] || settled.value?.status || 'unknown').slice(0, 200);
}

export function createWorktreeMonitor({
  listProjects, getReviewActivity, listPipelines, onStatus, notify, dispatch = () => {}, onRun = () => {},
  load = () => null, save = () => {}, reviewSeenAt = () => null,
  discover = discoverProjectCheckouts, getBranch = branchOf,
}) {
  let pending = null;
  let timer = null;
  let stopped = false;
  const snapshots = new Map();
  // Returns what this project's poll saw, for the run summary; null if the project went away.
  async function check(project) {
    let checkouts = 0;
    const errors = [];
    const reviews = [];
    const failures = [];
    const events = [];
    const tasks = [];
    for (const dir of await discover(project.dir)) {
      try {
        const branch = await getBranch(dir);
        if (!branch) continue;
        checkouts += 1;
        const key = JSON.stringify([project.id, dir, branch]);
        const previous = snapshots.get(key) || load(key) || {};
        const next = { ...previous };
        const [review, ci] = await Promise.allSettled([
          getReviewActivity(dir), listPipelines(dir, { ref: branch, limit: 100 }),
        ]);
        // A checkout can change branch while the API requests are in flight.
        if (await getBranch(dir) !== branch) {
          errors.push(`${dir}: branch changed during check; waiting for next poll`);
          continue;
        }
        let openMr = null;
        if (review.status === 'fulfilled' && !review.value.errors?.length && ['ok', 'no-pr'].includes(review.value.status)) {
          const items = review.value.reviews || [];
          openMr = items[0] || null;
          reviews.push(...items);
          const commentKey = (r, c) => JSON.stringify([r.url, c.id, c.createdAt]);
          const comments = items.flatMap((r) => (r.comments || []).map((c) => commentKey(r, c)));
          const fresh = previous.comments && comments.filter((key) => !previous.comments.includes(key));
          if (fresh?.length) events.push(`${branch}: ${fresh.length} new PR/MR comments`);
          next.comments = [...new Set([...(previous.comments || []), ...comments])].slice(-5000);
          // Like comments, conflicts are baselined on first sight so enabling the monitor does
          // not start an agent in every checkout at once.
          for (const r of items) {
            const added = previous.comments ? (r.comments || []).filter((c) => !previous.comments.includes(commentKey(r, c))) : [];
            if (added.length) tasks.push(buildMonitorTask('comments', { branch, review: r, comments: added }));
            if (r.hasConflicts && previous.conflicts && !previous.conflicts.includes(r.url)) {
              events.push(`${branch}: ${r.num || 'MR'} has conflicts with ${r.base}`);
              tasks.push(buildMonitorTask('conflict', { branch, review: r }));
            }
          }
          next.conflicts = items.filter((r) => r.hasConflicts).map((r) => r.url);
        } else {
          errors.push(`${branch}: ${review.status === 'fulfilled' && review.value.status === 'no-auth' ? 'connect GitHub/GitLab in Settings' : `review check unavailable (${failureReason(review)})`}`);
        }
        if (ci.status === 'fulfilled') {
          const latest = latestPipelines((ci.value.pipelines || []).filter((p) => p.refName === branch));
          const failed = latest.filter((p) => ['failed', 'failure', 'timed_out', 'action_required'].includes(p.conclusion || p.status));
          next.failures = failed.map((p) => ({ id: p.id, branch, title: p.title, url: p.url }));
          failures.push(...next.failures);
          next.failed = failed.map((p) => `${p.id}:${p.updatedAt}`);
          for (const p of failed) {
            if (!previous.failed?.includes(`${p.id}:${p.updatedAt}`)) {
              events.push(`${branch}: ${p.title} failed`);
              // Agents push their fixes, so only branches with an open MR get a task; a
              // failing main or an unpublished branch is only notified.
              if (openMr) tasks.push(buildMonitorTask('ci', { branch, pipeline: p, review: openMr }));
            }
          }
        } else {
          failures.push(...(previous.failures || []));
          errors.push(`${branch}: pipeline check unavailable (${failureReason(ci)})`);
        }
        if (stopped || !listProjects().some((p) => p.id === project.id && p.dir === project.dir)) return null;
        snapshots.set(key, next);
        save(key, next);
      } catch (error) {
        errors.push(`${dir}: branch monitoring unavailable (${error?.message || error})`);
      }
    }
    if (stopped || !listProjects().some((p) => p.id === project.id && p.dir === project.dir)) return null;
    onStatus(project, {
      checkedAt: Date.now(), errors, failures,
      review: errors.length ? null : summarizeReviewActivity({ status: reviews.length ? 'ok' : 'no-pr', reviews }, reviewSeenAt(project)),
    });
    if (events.length) notify(project, events);
    if (tasks.length) dispatch(project, tasks);
    return { checkouts, mrs: reviews.length, errors, events, tasks };
  }
  function tick() {
    if (stopped) return Promise.resolve();
    if (pending) return pending;
    const queue = [...listProjects()];
    const startedAt = Date.now();
    const run = { startedAt, projects: queue.length, checkouts: 0, mrs: 0, events: [], tasks: { ci: 0, comments: 0, conflict: 0 }, errors: [] };
    const worker = async () => {
      while (queue.length && !stopped) {
        const project = queue.shift();
        const name = project.name || project.id;
        try {
          const result = await check(project);
          if (!result) continue;
          run.checkouts += result.checkouts;
          run.mrs += result.mrs;
          run.events.push(...result.events.map((event) => `${name} · ${event}`));
          run.errors.push(...result.errors.map((error) => `${name} · ${error}`));
          for (const task of result.tasks) run.tasks[task.kind] += 1;
        } catch (error) {
          // One project must not stop the other checks.
          run.errors.push(`${name} · ${error?.message || error}`);
        }
      }
    };
    pending = Promise.all([worker(), worker()]).then(() => {
      if (stopped) return;
      const finishedAt = Date.now();
      onRun({ ...run, eventCount: run.events.length, events: run.events.slice(0, 50), errorCount: run.errors.length, errors: run.errors.slice(0, 50), finishedAt, durationMs: finishedAt - startedAt });
    }).finally(() => { pending = null; });
    return pending;
  }
  return {
    tick,
    start() {
      if (timer) return;
      stopped = false;
      void tick();
      timer = setInterval(() => { void tick(); }, MONITOR_INTERVAL);
      timer.unref?.();
    },
    stop() { stopped = true; clearInterval(timer); timer = null; },
  };
}
