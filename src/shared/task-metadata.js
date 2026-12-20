const MAX_DESCRIPTION_CHARS = 32_000;

const STATUS_ALIASES = new Map([
  ['started', 'in_progress'], ['in progress', 'in_progress'], ['in_progress', 'in_progress'],
  ['blocked', 'blocked'], ['todo', 'todo'], ['backlog', 'todo'], ['open', 'todo'],
  ['done', 'done'], ['completed', 'done'], ['deployed', 'done'], ['closed', 'done'],
  ['canceled', 'canceled'], ['cancelled', 'canceled'], ['duplicate', 'canceled'],
]);

const PRIORITY_ALIASES = new Map([
  ['urgent', 0], ['critical', 0], ['highest', 0], ['blocker', 0], ['p0', 0],
  ['high', 1], ['p1', 1],
  ['medium', 2], ['normal', 2], ['p2', 2],
  ['low', 3], ['p3', 3],
  ['lowest', 4], ['none', 4], ['no priority', 4], ['p4', 4],
]);

const text = (value, max = 1000) => String(value || '').trim().slice(0, max);

export function normalizeTaskMetadata(input, fetchedAt = Date.now()) {
  if (!input || input.linked === false) {
    return { phase: 'unlinked', linked: false, fetchedAt };
  }
  if (input.live !== true) throw new Error('Task metadata was not verified by a live tracker lookup');
  const provider = text(input.provider, 40).toLowerCase();
  const key = text(input.key, 80).toUpperCase();
  const title = text(input.title, 500);
  if (!provider || !key || !title) throw new Error('Task metadata is missing provider, key, or title');

  const rawStatus = text(input.status || input.state, 120);
  if (!rawStatus || rawStatus.toLowerCase() === 'unknown') throw new Error('Task metadata is missing a live status');
  const normalizedStatus = text(input.statusCategory, 40).toLowerCase();
  const statusCategory = STATUS_ALIASES.get(normalizedStatus)
    || STATUS_ALIASES.get(rawStatus.toLowerCase())
    || 'unknown';
  const priorityLabel = text(input.priorityLabel || input.priority, 80) || 'No priority';
  const explicitRank = Number(input.priorityRank);
  const priorityRank = Number.isInteger(explicitRank) && explicitRank >= 0 && explicitRank <= 4
    ? explicitRank
    : PRIORITY_ALIASES.get(priorityLabel.toLowerCase()) ?? 4;

  return {
    phase: 'ready',
    linked: true,
    live: true,
    provider,
    key,
    title,
    description: text(input.description, MAX_DESCRIPTION_CHARS),
    status: rawStatus || 'Unknown',
    statusCategory,
    priorityLabel,
    priorityRank,
    url: text(input.url, 2000),
    updatedAt: text(input.updatedAt, 100),
    source: text(input.source, 500),
    fetchedAt,
  };
}

export function parseTaskMetadataOutput(output, fetchedAt = Date.now()) {
  const raw = String(output || '').trim();
  const candidates = [...raw.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)].map((match) => match[1]).reverse();
  const first = raw.indexOf('{');
  const last = raw.lastIndexOf('}');
  if (first >= 0 && last > first) candidates.push(raw.slice(first, last + 1));
  let validationError = null;
  for (const candidate of candidates) {
    let parsed;
    try { parsed = JSON.parse(candidate); }
    catch { continue; }
    try { return normalizeTaskMetadata(parsed, fetchedAt); }
    catch (error) { validationError = error; }
  }
  if (validationError) throw validationError;
  throw new Error('Task agent did not return a valid JSON snapshot');
}

export function taskStatusRank(task) {
  return ({ blocked: 0, in_progress: 1, todo: 2, unknown: 3, done: 4, canceled: 5 })[task?.statusCategory] ?? 6;
}

export function ticketBranchName(ticket) {
  if (ticket.branchName) return ticket.branchName;
  return `${ticket.key}-${ticket.title}`.normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 100).replace(/-+$/g, '') || 'ticket';
}

export function compareProjectTasks(a, b) {
  const aLinked = a?.task?.phase === 'ready' && a.task.linked;
  const bLinked = b?.task?.phase === 'ready' && b.task.linked;
  if (aLinked !== bLinked) return aLinked ? -1 : 1;
  if (aLinked) {
    const priority = (a.task.priorityRank ?? 4) - (b.task.priorityRank ?? 4);
    if (priority) return priority;
    const status = taskStatusRank(a.task) - taskStatusRank(b.task);
    if (status) return status;
    const freshness = Date.parse(b.task.updatedAt || '') - Date.parse(a.task.updatedAt || '');
    if (Number.isFinite(freshness) && freshness) return freshness;
  }
  return (a?.name || '').localeCompare(b?.name || '');
}

export function taskMetadataPathAllowed(pathValue) {
  const segments = String(pathValue || '')
    .split(/[\\/\s"'=]+/)
    .map((part) => part.toLowerCase())
    .filter(Boolean);
  return !segments.some((part) => (
    /^\.env(?:\.|$)/.test(part)
    || ['.npmrc', '.netrc', '.pypirc', 'credentials', 'credentials.json', 'id_rsa', 'id_ed25519'].includes(part)
    || /(?:^|[-_.])secrets?(?:[-_.]|$)/.test(part)
    || /\.(?:pem|key|p12|pfx)$/.test(part)
  ));
}

export function normalizeReadOnlyAgentCommand(commandValue) {
  let command;
  if (Array.isArray(commandValue)
      && commandValue.length >= 3
      && /(?:^|\/)(?:ba|z|)sh$/.test(String(commandValue[0] || ''))
      && commandValue[1] === '-lc') {
    command = String(commandValue[2] || '').trim();
  } else {
    command = (Array.isArray(commandValue) ? commandValue.join(' ') : String(commandValue || '')).trim();
    const wrapped = command.match(/^(?:\/[^\s]+\/)?(?:ba|z|)sh\s+-lc\s+(["'])([\s\S]*)\1$/);
    if (wrapped) command = wrapped[2].trim();
  }
  return command;
}

// Verb tokens that imply a tracker/knowledge-base mutation. An MCP tool whose name carries
// any of these is denied to task discovery, which must stay strictly read-only.
const MCP_WRITE_TOKENS = new Set(('create update edit delete remove add insert transition assign unassign '
  + 'comment reply resolve close reopen write upload download import export set post send submit queue schedule '
  + 'run execute trigger cancel retry merge push patch save anonymize archive restore rename duplicate clone '
  + 'move link unlink star vote warm').split(' '));
const MCP_READ_TOKENS = new Set(('get list search fetch lookup read view describe aggregate query expand find '
  + 'info whoami userinfo me status preview details summary current').split(' '));

// Read-only MCP tools (Jira/Linear/GitHub trackers, the project knowledge base, etc.) may be
// used to resolve the current user and list assigned tickets. Deny anything that could mutate.
export function readOnlyMcpToolAllowed(toolName = '') {
  if (!/^mcp__/.test(String(toolName))) return false;
  const op = String(toolName).split('__').pop() || '';
  const tokens = op.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  if (tokens.some((token) => MCP_WRITE_TOKENS.has(token))) return false;
  return tokens.some((token) => MCP_READ_TOKENS.has(token));
}

// Creating a worktree for a ticket may move that ticket into an in-progress status — the ONLY
// tracker mutation Helmdeck performs. These allow a single status transition and nothing else.
const MCP_DESTRUCTIVE_TOKENS = new Set(('create delete remove add comment worklog link unlink assign '
  + 'close reopen archive edit set rename duplicate clone import export upload').split(' '));
export function ticketStatusMcpToolAllowed(toolName = '') {
  if (!/^mcp__/.test(String(toolName))) return false;
  const op = String(toolName).split('__').pop() || '';
  const tokens = op.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  if (tokens.some((token) => MCP_DESTRUCTIVE_TOKENS.has(token))) return false;
  // Jira: transitionJiraIssue. Generic: a transition, or moving an issue between states.
  if (tokens.includes('transition')) return true;
  return tokens.includes('move') && tokens.includes('issue');
}

export function ticketStatusCommandAllowed(commandValue) {
  const command = normalizeReadOnlyAgentCommand(commandValue);
  if (!command || /[;&|`$><\n\r]/.test(command) || !taskMetadataPathAllowed(command)) return false;
  // Allow only a status transition on an existing issue (jira/linear CLIs); deny other mutations.
  if (/^jira\s+issue\s+(?:move|transition)\b/i.test(command)) return true;
  return /^(?:linear|npm|pnpm|yarn)\b.*\bissue\b.*(?:--state|--status|\bmove\b|\btransition\b)/i.test(command);
}

export function taskMetadataCommandAllowed(commandValue) {
  const command = normalizeReadOnlyAgentCommand(commandValue);
  if (!command || /[;&|`$><\n\r]/.test(command) || !taskMetadataPathAllowed(command)) return false;
  if (/\b(create|update|delete|remove|comment|transition|assign|write|upload|link|unlink|push|commit|merge|rebase|reset|checkout|switch|mark|queue|copy)\b/i.test(command)) return false;
  if (/^(pwd\b|ls(?:\s|$)|cat\s|head\s|tail\s|wc\s|rg\s|grep\s|sed\s+-n\b)/.test(command)) return true;
  if (/^git\s+(?:status|diff|show|log|branch|ls-files|rev-parse)\b/.test(command)) return true;
  if (/^(?:jira|linear)\b.*\b(?:issues?|view|get|show|search|list|status|details|me|whoami|viewer|projects|teams)\b/i.test(command)) return true;
  if (/^(?:gh|glab)\s+issue\s+(?:view|list|status)\b/i.test(command)) return true;
  if (/^(?:npm|pnpm|yarn)\b.*\b(?:issues?|view|get|show|search|list|status|details|me|whoami|viewer|projects|teams)\b/i.test(command)) return true;
  if (/^(?:node|bun|npx)\b.*(?:get|read|show|view|list|search|issue)[-_a-z0-9./]*\b/i.test(command)) return true;
  return /^curl\b(?!.*(?:-X|--request|--data|-d\b|--form|-F\b|--upload-file))/i.test(command);
}
