import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { parseTaskMetadataOutput } from '../shared/task-metadata.js';

const exec = promisify(execFile);

export async function projectBranch(dir) {
  try {
    const { stdout } = await exec('git', ['-C', dir, 'symbolic-ref', '--quiet', '--short', 'HEAD'], {
      maxBuffer: 1_000_000,
      timeout: 10_000,
    });
    return stdout.trim();
  } catch {
    return '';
  }
}

const HOUR = 60 * 60_000;
const SETTLED = new Set(['done', 'canceled']);

// Each lookup runs a whole agent, so the five-minute scheduler only re-reads a task when its
// snapshot is stale: every 3 hours while the task is open, daily once settled or unlinked.
export function projectTaskDue(task, now = Date.now()) {
  if (!task || !['ready', 'unlinked', 'error'].includes(task.phase)) return true;
  const checkedAt = Math.max(Number(task.fetchedAt) || 0, Number(task.lastRefreshAttemptAt) || 0);
  const settled = task.phase === 'unlinked' || SETTLED.has(task.statusCategory);
  return now - checkedAt >= (settled ? 24 * HOUR : 3 * HOUR);
}

export function buildTaskMetadataPrompt(project, branch, reviewTarget = null) {
  return [
    'Determine which external task, if any, this checkout implements and fetch its current metadata.',
    `Checkout: ${project.dir}`,
    `Branch: ${branch || '(not available)'}`,
    `Helmdeck project name: ${project.name || ''}`,
    ...(reviewTarget ? [
      'Selected code review target:',
      JSON.stringify({
        ref: reviewTarget.ref || '',
        title: reviewTarget.title || '',
        description: String(reviewTarget.description || '').slice(0, 20_000),
        branch: reviewTarget.branch || '',
        base: reviewTarget.base || '',
        repos: reviewTarget.repos || [],
      }, null, 2),
    ] : []),
    '',
    'Inspect repository configuration, AGENTS.md/CLAUDE.md, .deck, .codex/.claude rules and skills, and the branch/task key.',
    'Use the repository-provided read-only tracker tooling or authenticated CLI to fetch the live task. The source may be Linear, Jira, GitHub Issues, or another tracker.',
    'Invoke the tracker command directly without source/nvm wrappers, shell chaining, redirection, or mutation flags.',
    'Do not modify the repository or tracker. Do not create comments, transitions, assignments, links, or files. Never include credentials or tokens.',
    'Do not infer title, status, description, or priority from branch names or commits. They must come from a successful live tracker response.',
    '',
    'Return exactly one JSON object and no prose:',
    '{',
    '  "linked": true,',
    '  "live": true,',
    '  "provider": "linear|jira|github|other",',
    '  "key": "AIR-123",',
    '  "title": "task title",',
    '  "description": "current task description",',
    '  "status": "provider status name",',
    '  "statusCategory": "todo|in_progress|blocked|done|canceled|unknown",',
    '  "priorityLabel": "Urgent|High|Medium|Low|No priority",',
    '  "priorityRank": 0,',
    '  "url": "https://...",',
    '  "updatedAt": "ISO timestamp when available",',
    '  "source": "short non-secret explanation of the config/tool used"',
    '}',
    'priorityRank is 0 for the highest priority and 4 for no/lowest priority.',
    'If no task can be identified, return exactly {"linked":false}.',
    'If a task key is identified but the live tracker lookup fails, return {"linked":true,"live":false}.',
  ].join('\n');
}

export async function readProjectTask(project, runAgent, fetchedAt = Date.now()) {
  const branch = await projectBranch(project.dir);
  const output = await runAgent(buildTaskMetadataPrompt(project, branch));
  return parseTaskMetadataOutput(output, fetchedAt);
}

export async function readReviewTask(project, reviewTarget, runAgent, fetchedAt = Date.now()) {
  const branch = reviewTarget?.branch || await projectBranch(project.dir);
  const output = await runAgent(buildTaskMetadataPrompt(project, branch, reviewTarget));
  return parseTaskMetadataOutput(output, fetchedAt);
}
