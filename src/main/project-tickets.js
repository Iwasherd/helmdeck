import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { normalizeTaskMetadata, compareProjectTasks } from '../shared/task-metadata.js';

const exec = promisify(execFile);

// Shared tracker-discovery preamble: how to find the right tracker and scope for this
// checkout. Reused by assigned-ticket discovery and single-ticket analysis.
function trackerContextLines(project, agentInstructions) {
  return [
    `Checkout: ${project.dir}`,
    `Helmdeck project name: ${project.name || ''}`,
    agentInstructions ? `Project agent instructions (context for discovering the tracker):\n${agentInstructions}` : '',
    'Inspect AGENTS.md/CLAUDE.md, .deck, .codex/.claude settings and skills, README, and repository-provided tracker tools to identify the correct tracker and project/team/repository scope.',
    'Use targeted rg searches and bounded Read ranges for configuration/tool source. Do not recursively dump dependency folders or entire large helper files.',
    'The source may be Linear, Jira, GitHub Issues, or another tracker. Use existing authenticated read-only tooling; do not assume Linear or infer tracker identity from the Helmdeck project name.',
  ];
}

export function buildAssignedTicketsPrompt(project, agentInstructions = '') {
  return [
    'Find ALL unfinished external tickets assigned to the authenticated tracker user for this repository/project.',
    ...trackerContextLines(project, agentInstructions),
    'The tracker may be reachable ONLY through an MCP server (for example Atlassian/Jira, Linear, GitHub) or the project knowledge base. Use those read-only MCP tools directly (identity lookup, then a current-user assigned-issue query) when no authenticated CLI is on PATH.',
    'If the CLI lacks identity or assignee-list operations, inspect its non-secret helper source and invoke its existing read-only API/auth helpers in memory through node/bun. Do not print credentials, read environment files directly, write scripts, or change the tooling. Use function expressions rather than arrows in inline commands (shell redirection/chaining characters are denied).',
    'Resolve the CURRENT authenticated tracker user through a live identity lookup (or a documented current-user filter), not git author identity or a guessed name. Filter tickets by that assignee AND the repository-relevant tracker scope.',
    'Include backlog, todo, blocked, in progress, and review. Exclude done/completed and canceled tickets. Follow every page/cursor until all matching tickets have been fetched. Do not silently return a first page or a sample.',
    'Fetch compact list metadata only: key, title, status, priority, source URL, updatedAt, and optional tracker branch. Do not fetch or return descriptions, comments, or attachments. Use small pages (for example 25) so individual tool results stay readable.',
    'Use live tracker responses for all ticket fields; never invent metadata from branch names, commits, or local notes.',
    'Invoke read-only tracker commands directly without shell chaining, source/nvm wrappers, redirection, or mutation flags.',
    'Never modify files, git state, or the tracker. Never reveal credentials, environment-file contents, or tokens.',
    'If scope, user identity, authentication, pagination, or lookup cannot be verified, return {"live":false,"error":"specific reason"}; a failed lookup is NOT an empty ticket list.',
    'Return exactly one JSON object, no prose:',
    '{"live":true,"complete":true,"provider":"linear|jira|github|other","scope":"verified tracker project/team/repository","assignee":"verified user identifier/name","source":"non-secret tooling/config used","tickets":[{"key":"AIR-123","title":"Live title","status":"In Review","statusCategory":"in_progress","priorityLabel":"High","priorityRank":1,"url":"https://tracker/issue/...","updatedAt":"ISO timestamp if available","branchName":"tracker-provided git branch name if available"}]}',
    'Every ticket URL must identify that specific issue. For GitHub use owner/repo#number as the key. Priority rank is 0 (highest) through 4 (none/lowest).',
    'Keep scope and assignee short and readable (for example "Acme / ACME" and "Jane Doe"); put the brief tooling and pagination verification in source, not in these display labels.',
  ].filter(Boolean).join('\n\n');
}

// Deep triage of ONE ticket for a human clearing a queue of 10-29/day, many of them
// AI-generated. The verdict leads so a reviewer can accept/reframe/drop in seconds; the
// seven sections below it justify that verdict with live tracker and codebase evidence.
export function buildTicketAnalysisPrompt(project, ticket = {}, agentInstructions = '') {
  const key = String(ticket.key || '').trim();
  const title = String(ticket.title || '').trim();
  const url = String(ticket.url || '').trim();
  const provider = String(ticket.provider || '').trim();
  return [
    'Triage ONE tracker ticket end-to-end BEFORE any implementation and report your findings in chat. Many tickets in this queue are AI-generated and may be vague, duplicated, over-engineered, or not worth doing. Your job is to let a human decide fast whether this ticket is real and needed. This is a strictly read-only investigation: do not write, edit, or modify any code, files, git state, or the tracker.',
    `Target ticket: ${key}${title ? ` — ${title}` : ''}`,
    url ? `Ticket URL: ${url}` : 'Ticket URL: not provided — resolve it from the key and tracker scope.',
    provider ? `Tracker provider hint: ${provider}` : '',
    ...trackerContextLines(project, agentInstructions),
    'The tracker may be reachable ONLY through an MCP server (for example Atlassian/Jira, Linear, GitHub) or the project knowledge base. Use those read-only MCP tools directly (fetch the ticket, then search for related issues) when no authenticated CLI is on PATH.',
    'Fetch the ticket live before analyzing it: title, full description, acceptance criteria, status, priority, labels, linked/blocking issues, and any comments that carry requirements. Never invent requirements, ticket keys, URLs, or field values; when a field is missing or ambiguous, say so explicitly.',
    'Report a Markdown document in English. Start with a TL;DR block so a reviewer clearing a large queue can decide in seconds, then the seven detailed sections that justify it.',
    '## TL;DR — One line each: **Verdict** (Proceed / Reframe / Drop); **Confidence** (high / medium / low); **Slop risk** (low / medium / high) with the single biggest reason; **One-sentence summary** of what the ticket actually asks for. Treat a ticket as likely slop when it is vague or unfalsifiable, duplicates existing tickets or shipped behavior, has no concrete user/operator value, contradicts how the system already works, or specifies an over-engineered solution to a thin problem.',
    '## 1. Requirements — Restate the requirements from the LIVE tracker data only. Quote the actual requirement text, list acceptance criteria, and cite the ticket URL. Mark every missing or ambiguous field explicitly instead of guessing.',
    '## 2. Duplicates & related work — Search the tracker for similar or duplicate tickets (keyword search on the title and key terms within the same project/area, plus linked and blocking issues). List each candidate as `KEY — title — URL` with a one-line reason and a verdict (duplicate / partial overlap / related but distinct). If none exist, say so and state exactly what you searched.',
    '## 3. What is actually being asked — Explain the request in plain language. Provide a short glossary that DEFINES every domain or technical term you use. Ground EACH requirement in how the system behaves TODAY: cite concrete code locations as `path/file.js:line` and describe the current behavior the requirement changes or extends. Turn vague asks into concrete statements anchored to current behavior; where the ask stays undefined after investigation, flag it as underspecified rather than inventing an interpretation.',
    '## 4. Business sense — Judge whether the task is worth doing: the concrete user/operator problem it solves, who benefits, rough value versus effort, whether an existing feature or workaround already covers it, and any conflict with current behavior. Be candid when the value looks low, speculative, or absent.',
    '## 5. Codebase impact (KISS & DRY) — Identify the component(s) that own the behavior. Estimate scope: list the specific files/modules that would change and why. Prefer the smallest change that reuses existing contracts and flows; call out and justify any new abstraction, option, or cross-module plumbing, and flag anything that would duplicate existing logic.',
    '## 6. Recommendation — Restate and justify the TL;DR verdict (Proceed / Reframe / Drop). If the task can be scoped or explained differently (a simpler framing, a smaller slice, or an existing mechanism), spell that out. State plainly whether the ticket is needed at all and why; if it should be dropped or sent back, give the one or two questions the author must answer first.',
    '## 7. Diagrams — Provide full Mermaid diagrams in ```mermaid fenced blocks using REAL component/function/file names from the code (no placeholders). Include at least: (a) the current flow for every area the ticket touches, and (b) the proposed flow with the new or changed parts clearly marked (for example with a distinct style or label). Choose flowchart or sequenceDiagram as fits; include every relevant node and edge — do not abbreviate. Omit this section only if the verdict is Drop and no code change is implied.',
    'Evidence rules: every statement about current behavior must cite `path/file.js:line`; every tracker fact must cite a ticket KEY or URL. Keep each Mermaid diagram valid and self-contained. Use targeted rg searches and bounded Read ranges; do not dump whole files or dependency trees. Stay proportionate — this ticket is one of many today, so investigate deeply enough to back the verdict and stop.',
    'If the ticket cannot be fetched or identified (authentication, scope, or a missing/invalid URL), stop and report exactly why instead of guessing its contents.',
    'Never modify files, git state, or the tracker. Never reveal credentials, environment-file contents, or tokens.',
  ].filter(Boolean).join('\n\n');
}

// Prompt for the single mutation Helmdeck makes: move a ticket into an in-progress status after a
// worktree is created for it. Strictly one transition; best-effort (reports moved:false if it
// cannot or should not change the status).
export function buildTicketStartPrompt(project, ticket = {}, agentInstructions = '') {
  const key = String(ticket.key || '').trim();
  const url = String(ticket.url || '').trim();
  const provider = String(ticket.provider || '').trim();
  return [
    'A git worktree/branch was just created to start work on ONE tracker ticket. Move that ticket into an in-progress status so the tracker reflects that work has started. Perform exactly one state transition and nothing else: do not edit fields, add comments, assign, relabel, or touch any other ticket.',
    `Target ticket: ${key}`,
    url ? `Ticket URL: ${url}` : 'Ticket URL: not provided — resolve it from the key and tracker scope.',
    provider ? `Tracker provider hint: ${provider}` : '',
    ...trackerContextLines(project, agentInstructions),
    'The tracker may be reachable ONLY through an MCP server (for example Atlassian/Jira, Linear, GitHub) or a repository CLI. Read the ticket and its available transitions with read-only tools, then apply the change with a single transition/move/state-update operation.',
    'First read the ticket\'s CURRENT status. If it is already in an in-progress, review, or done category, make NO change and report it unchanged. Only transition tickets still in a backlog/todo/open/blocked category.',
    'Pick the destination whose category is "in progress" (Jira: statusCategory key "indeterminate"; Linear: a "started" workflow state; a status literally named "In Progress" or the project\'s equivalent). For Jira, list the available transitions for the issue and choose the transition whose target status has that category, then apply it. Never invent a transition id or status name.',
    'Make no other change. Do not modify files or git state. Never reveal credentials, environment-file contents, or tokens.',
    'If the status cannot or should not be changed (no in-progress transition available, insufficient permission, ticket not found, or a tracker without workflow status such as plain GitHub Issues), do NOT force anything — report moved:false with a short reason.',
    'Return exactly one JSON object, no prose: {"live":true,"moved":true|false,"key":"TICKET-KEY","from":"previous status or empty","to":"new status or empty","reason":"short explanation when not moved"}.',
  ].filter(Boolean).join('\n\n');
}

export function parseTicketStartResult(output) {
  const raw = String(output || '').trim();
  const first = raw.indexOf('{');
  const last = raw.lastIndexOf('}');
  let input;
  try { input = JSON.parse(raw.slice(first, last + 1)); }
  catch { throw new Error('Ticket start did not return valid JSON'); }
  return {
    moved: input.moved === true,
    key: String(input.key || '').trim(),
    from: String(input.from || '').trim(),
    to: String(input.to || '').trim(),
    reason: String(input.reason || '').trim(),
  };
}

export function parseAssignedTickets(output, fetchedAt = Date.now()) {
  const raw = String(output || '').trim();
  const first = raw.indexOf('{');
  const last = raw.lastIndexOf('}');
  let input;
  try { input = JSON.parse(raw.slice(first, last + 1)); }
  catch { throw new Error('Ticket lookup did not return valid JSON'); }
  if (input.live !== true) throw new Error(input.error || 'Ticket lookup was not verified live');
  if (input.complete !== true) throw new Error('Ticket lookup did not finish fetching every page');
  if (!input.provider || !input.scope || !input.assignee || !Array.isArray(input.tickets)) {
    throw new Error('Ticket lookup is missing tracker scope, assignee, or tickets');
  }
  const seen = new Set();
  const tickets = input.tickets.map((ticket) => {
    const task = normalizeTaskMetadata({ ...ticket, provider: input.provider, live: true, linked: true, source: input.source }, fetchedAt);
    if (!/^https?:\/\//i.test(task.url)) throw new Error(`Ticket ${task.key} is missing a source URL`);
    return { ...task, branchName: String(ticket.branchName || '').trim().slice(0, 250) };
  }).filter((task) => {
    if (['done', 'canceled'].includes(task.statusCategory) || seen.has(task.url)) return false;
    seen.add(task.url);
    return true;
  }).sort((a, b) => compareProjectTasks({ task: a }, { task: b }));
  return {
    provider: String(input.provider), scope: String(input.scope), assignee: String(input.assignee),
    source: String(input.source || ''), fetchedAt, tickets,
  };
}

export async function listTicketWorktrees(dir) {
  const { stdout } = await exec('git', ['-C', dir, 'worktree', 'list', '--porcelain', '-z'], { timeout: 10_000, maxBuffer: 4_000_000 });
  const result = [];
  let entry = null;
  for (const field of stdout.split('\0')) {
    if (field.startsWith('worktree ')) {
      entry = { path: field.slice(9), branch: '' };
      result.push(entry);
    } else if (entry && field.startsWith('branch refs/heads/')) entry.branch = field.slice(18);
  }
  return result.filter((item) => resolve(item.path) !== resolve(dir) && existsSync(item.path));
}

export function matchTicketWorktrees(ticket, worktrees, projects) {
  const key = ticket.key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Numeric issue numbers alone are ambiguous; use explicit links or the tracker branch.
  const keyPattern = /^[A-Z][A-Z0-9]+-\d+$/i.test(ticket.key)
    ? new RegExp(`(?:^|[^a-z0-9])${key}(?=$|[^a-z0-9])`, 'i') : null;
  return worktrees.flatMap((worktree) => {
    const project = projects.find((p) => resolve(p.dir) === resolve(worktree.path));
    const link = project?.ticketLink || project?.task;
    const hasLink = link?.url || (link?.provider && link?.key);
    const linked = hasLink
      ? (link.url === ticket.url || (link.provider === ticket.provider && link.key?.toUpperCase() === ticket.key))
      : (ticket.branchName && worktree.branch === ticket.branchName) || keyPattern?.test(worktree.branch);
    return linked ? [{ ...worktree, projectId: project?.id || null }] : [];
  });
}

export const TICKETS_STALE_MS = 24 * 60 * 60_000;

// Background refresh for ticket lists the user has already loaded (a cached snapshot exists)
// once the last successful fetch is older than maxAgeMs. A failed attempt waits retryMs so an
// expired tracker login does not rerun the agent on every tick.
export function createStaleTicketsRefresher({ listProjects, load, refresh, maxAgeMs = TICKETS_STALE_MS, retryMs = 60 * 60_000, now = Date.now }) {
  const attempts = new Map();
  let running = null;
  return () => {
    if (running) return running;
    running = (async () => {
      for (const project of listProjects()) {
        const fetchedAt = load(project.id)?.fetchedAt;
        const at = now();
        if (!fetchedAt || at - fetchedAt < maxAgeMs || at - (attempts.get(project.id) || 0) < retryMs) continue;
        attempts.set(project.id, at);
        try { await refresh(project); }
        catch (error) { console.log(`[tickets] background refresh failed for ${project.name || project.id}:`, error?.message || error); }
      }
    })().finally(() => { running = null; });
    return running;
  };
}

// Cache tracker snapshots, but always inspect Git afresh: worktrees can be created outside Helmdeck.
export function createProjectTicketsService({ load, save, runAgent, listWorktrees = listTicketWorktrees, listProjects }) {
  const pending = new Map();
  return async (project, { refresh = false, agentInstructions = '' } = {}) => {
    let snapshot = load(project.id);
    if (refresh || !snapshot) {
      if (!pending.has(project.id)) {
        const request = (async () => {
          const result = parseAssignedTickets(await runAgent(project, buildAssignedTicketsPrompt(project, agentInstructions)));
          save(project.id, result);
          return result;
        })();
        pending.set(project.id, request);
        request.finally(() => { pending.delete(project.id); }).catch(() => {});
      }
      snapshot = await pending.get(project.id);
    }
    let worktrees = [];
    let worktreeError = '';
    try { worktrees = await listWorktrees(project.dir); }
    catch (error) { worktreeError = `Could not inspect worktrees: ${error.message || error}`; }
    const projects = listProjects();
    return {
      ...snapshot, projectId: project.id, projectName: project.name, worktreeError,
      tickets: snapshot.tickets.map((ticket) => ({ ...ticket, worktrees: matchTicketWorktrees(ticket, worktrees, projects) })),
    };
  };
}
