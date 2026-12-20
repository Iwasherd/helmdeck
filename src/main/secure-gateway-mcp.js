// Secure data gateway: the cloud agent plans and writes queries, Helmdeck runs them locally and
// returns only masked, size-bounded output. Also provides the PreToolUse guard that blocks direct
// leak paths (psql, kubectl logs, Metabase in the browser, Datadog) for gateway-enabled projects.
import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import { execFile } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createMasker } from './secure-mask.js';
import { postgresMissingFields, runPostgresQuery } from './secure-postgres.js';

export const SECURE_SOURCES_FILE = 'secure-sources.json';
export const SECURE_SOURCES_LAST_GOOD_FILE = 'secure-sources.last-good.json';
export const SQL_DEFAULT_LIMIT = 50;
export const SQL_MAX_LIMIT = 200;
const SQL_TIMEOUT_MS = 30_000;
const LOGS_TIMEOUT_MS = 30_000;
const LOGS_DEFAULT_TAIL = 2000;
const LOGS_MAX_TAIL = 10_000;
const LOGS_MAX_SINCE_SECONDS = 72 * 3600;
const DATADOG_MAX_SINCE_SECONDS = 15 * 24 * 3600;
const DATADOG_DEFAULT_PAGE = 500;
const DATADOG_MAX_PAGE = 1000;
// Covers capturing the Datadog UI headers in a hidden window (up to 30s, twice on a stale token) plus the request.
const DATADOG_TIMEOUT_MS = 90_000;
const SQL_MAX_CELL_CHARS = 300;
const SQL_MAX_OUTPUT_CHARS = 30_000;

export const BLOCK_MESSAGE = 'Blocked by the Helmdeck secure gateway: direct access to production data is not '
  + 'allowed in this project. Use the secure_sql / secure_logs tools.';

export const SECURE_GATEWAY_PROMPT = [
  'Secure data gateway (this project): production data (database, Kubernetes logs) is reachable ONLY through '
  + 'the MCP tools secure_sql and secure_logs. Direct paths (psql, pg_dump, kubectl logs/exec/port-forward/cp/'
  + 'attach, curl to Metabase, the Helmdeck browser on Metabase, Datadog tools) are blocked.',
  'secure_sql runs read-only: on dev and staging through Kubernetes Postgres, on prod through Metabase. '
  + 'secure_logs reads kubectl logs, or Datadog logs on envs with a datadogUrl and no kubeContext (prod). '
  + 'Credentials never reach you; do not try to read Kubernetes secrets.',
  'When the tool secure_sql_write is available, use it for writes and migrations on the envs it lists '
  + '(never prod). Without it, writes are not possible: ask the user to run the SQL.',
  'Tool output is masked: personal values appear as tokens like <IBAN_1>, <EMAIL_2>, <NAME_3>, <CARD_1>; free '
  + 'text appears as <HIDDEN_TEXT len=N>. To filter by a masked value, pass the token back unchanged in later '
  + "queries (in SQL inside quotes, e.g. WHERE iban = '<IBAN_1>'); Helmdeck substitutes the real value locally. "
  + 'IBAN, card and account tokens show the last 4 characters (<IBAN_3…0021>), so you can match an account named by its ending. '
  + 'Do exact or partial comparisons inside SQL and return booleans or counts: stored IBANs may contain spaces, so compare '
  + "replace(upper(col), ' ', '') = replace(upper('<IBAN_1>'), ' ', ''), or use right(...) / position(...) against a token. "
  + 'Do not try to unmask or guess real values.',
].join('\n');

// ---------------------------------------------------------------------------------------------
// Config (~/.config/helmdeck/secure-sources.json). Contains no secrets: the Metabase and Datadog
// sessions come from the Helmdeck browser cookies, kubectl uses the local kubeconfig, and the Postgres block only
// names the Kubernetes secret keys (the values are read by the gateway at query time).

// Projects are keyed by Helmdeck project id. See docs/secure-gateway.md for the per-env fields.
export function secureSourcesTemplate() {
  return { projects: {} };
}

export function secureSourcesPath(configDir) {
  return join(configDir, SECURE_SOURCES_FILE);
}

function lastGoodPath(configDir) {
  return join(configDir, SECURE_SOURCES_LAST_GOOD_FILE);
}

function isSources(value) {
  return Boolean(value && typeof value === 'object' && value.projects && typeof value.projects === 'object');
}

function readSources(file) {
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    return isSources(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function loadSecureSources(configDir) {
  const file = secureSourcesPath(configDir);
  if (!existsSync(file)) {
    mkdirSync(configDir, { recursive: true });
    try {
      writeFileSync(file, `${JSON.stringify(secureSourcesTemplate(), null, 2)}\n`, { mode: 0o600, flag: 'wx' });
    } catch (err) {
      if (err?.code !== 'EEXIST') throw err;
    }
  }
  try { chmodSync(file, 0o600); } catch { /* best effort */ }
  const sources = readSources(file);
  const backup = lastGoodPath(configDir);
  if (sources) {
    const text = `${JSON.stringify(sources, null, 2)}\n`;
    try {
      if (!existsSync(backup) || readFileSync(backup, 'utf8') !== text) writeFileSync(backup, text, { mode: 0o600 });
    } catch { /* best effort */ }
    return sources;
  }
  // Fail closed: a broken file keeps the last valid config, so its blocking rules stay active.
  const lastGood = readSources(backup);
  console.warn(`[secure] ${SECURE_SOURCES_FILE} is invalid; using ${lastGood ? 'the last valid copy' : 'an empty config'}`);
  return lastGood || secureSourcesTemplate();
}

export function projectGatewayConfig(sources, projectId) {
  const config = sources?.projects?.[projectId];
  return config && typeof config === 'object' ? { envs: {}, ...config } : null;
}

function urlHost(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  try {
    return new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`).hostname.toLowerCase();
  } catch {
    return '';
  }
}

// Hosts that serve production data (Metabase, Datadog): only the gateway may call them.
export function protectedHostsOf(config) {
  const hosts = new Set();
  for (const env of Object.values(config?.envs || {})) {
    for (const url of [env?.metabaseUrl, env?.datadogUrl]) {
      const host = urlHost(url);
      if (host) hosts.add(host);
    }
  }
  return [...hosts];
}

// ---------------------------------------------------------------------------------------------
// Leak-path guard (used as an SDK PreToolUse hook, which runs in every permission mode).

const DB_CLIENT_RE = /\b(psql|pg_dump|pg_dumpall)\b/i;
const KUBECTL_RE = /\bkubectl\b[^\n;&|]*?\s(logs|exec|port-forward|cp|attach|debug)(?=\s|$)/i;

// `kubectl get secret(s)` (also `get pods,secrets`, `get secret/name`, `get --raw .../secrets`) would
// let the agent read database credentials through Bash.
const SECRET_TOKEN_RE = /(?:^|[,/])secrets?(?=$|[,/.])/i;

function kubectlReadsSecrets(text) {
  return text.split(/[;&|\n]+/).some((segment) => {
    if (!/\bkubectl\b/i.test(segment)) return false;
    const tokens = segment.split(/\s+/);
    const getAt = tokens.indexOf('get');
    return getAt !== -1 && tokens.slice(getAt + 1).some((token) => SECRET_TOKEN_RE.test(token.replace(/^['"]|['"]$/g, '')));
  });
}

function hostMatches(host, hosts) {
  return !!host && hosts.some((item) => host === item || host.endsWith(`.${item}`));
}

export function bashCommandBlocked(command, metabaseHosts = []) {
  const text = String(command || '');
  if (DB_CLIENT_RE.test(text) || KUBECTL_RE.test(text) || kubectlReadsSecrets(text)) return true;
  const lower = text.toLowerCase();
  return metabaseHosts.some((host) => lower.includes(host));
}

// Returns null to let the normal permission flow continue, or { message } to deny.
export function secureToolDecision(toolName, input, { metabaseHosts = [], browserUrl = '' } = {}) {
  const name = String(toolName || '');
  const args = input && typeof input === 'object' ? input : {};
  const deny = { message: BLOCK_MESSAGE };
  if (/^mcp__/i.test(name) && /datadog/i.test(name)) return deny;
  // Bash and any other tool that runs a shell command (background/monitor variants).
  if (typeof args.command === 'string' && bashCommandBlocked(args.command, metabaseHosts)) return deny;
  if (/^(?:mcp__browser__|browser_)/.test(name)) {
    if (hostMatches(urlHost(args.url), metabaseHosts)) return deny;
    if (hostMatches(urlHost(browserUrl), metabaseHosts)) return deny;
  }
  if (name === 'WebFetch' && hostMatches(urlHost(args.url), metabaseHosts)) return deny;
  return null;
}

export function createSecureToolGuard({ metabaseHosts = [], currentBrowserUrl = () => '' } = {}) {
  return async (input) => {
    let decision;
    try {
      decision = secureToolDecision(input?.tool_name, input?.tool_input, {
        metabaseHosts,
        browserUrl: String(currentBrowserUrl() || ''),
      });
    } catch {
      decision = { message: 'Blocked by the Helmdeck secure gateway: the guard failed to evaluate this tool call.' };
    }
    if (!decision) return {};
    return {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: decision.message,
      },
    };
  };
}

// ---------------------------------------------------------------------------------------------
// SQL validation (PostgreSQL dialect).

const FORBIDDEN_SQL_RE = new RegExp(`\\b(${[
  'insert', 'update', 'delete', 'merge', 'upsert', 'alter', 'drop', 'create', 'truncate', 'grant', 'revoke',
  'copy', 'call', 'do', 'execute', 'set', 'vacuum', 'lock', 'into', 'refresh', 'notify', 'setval', 'nextval',
  'pg_sleep\\w*', 'dblink\\w*', 'lo_\\w+', 'pg_read_file', 'pg_read_binary_file', 'pg_ls_dir',
  'pg_terminate_backend', 'pg_cancel_backend',
].join('|')})\\b`, 'i');

// Splits SQL into `clean` (comments removed, literals kept) and `code` (comments removed and every
// string literal / quoted identifier emptied) so keyword checks never look inside literals.
export function scanSql(sql) {
  const text = String(sql ?? '');
  let clean = '';
  let code = '';
  let i = 0;
  const n = text.length;
  while (i < n) {
    const ch = text[i];
    const next = text[i + 1];
    if (ch === '-' && next === '-') {
      const end = text.indexOf('\n', i);
      i = end === -1 ? n : end;
      clean += ' ';
      code += ' ';
      continue;
    }
    if (ch === '/' && next === '*') {
      let depth = 1;
      let j = i + 2;
      while (j < n && depth > 0) {
        if (text[j] === '/' && text[j + 1] === '*') { depth += 1; j += 2; }
        else if (text[j] === '*' && text[j + 1] === '/') { depth -= 1; j += 2; }
        else j += 1;
      }
      if (depth > 0) throw new Error('Unterminated block comment.');
      i = j;
      clean += ' ';
      code += ' ';
      continue;
    }
    if (ch === "'" || ch === '"') {
      const backslashEscapes = ch === "'" && /[eE]/.test(text[i - 1] || '') && !/\w/.test(text[i - 2] || '');
      let j = i + 1;
      let closed = false;
      while (j < n) {
        if (backslashEscapes && text[j] === '\\') { j += 2; continue; }
        if (text[j] === ch) {
          if (text[j + 1] === ch) { j += 2; continue; }
          closed = true;
          break;
        }
        j += 1;
      }
      if (!closed) throw new Error('Unterminated string literal or quoted identifier.');
      clean += text.slice(i, j + 1);
      code += ch + ch;
      i = j + 1;
      continue;
    }
    if (ch === '$' && !/\w/.test(text[i - 1] || '')) {
      const tag = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(text.slice(i));
      if (tag) {
        const end = text.indexOf(tag[0], i + tag[0].length);
        if (end === -1) throw new Error('Unterminated dollar-quoted string.');
        clean += text.slice(i, end + tag[0].length);
        code += "''";
        i = end + tag[0].length;
        continue;
      }
    }
    clean += ch;
    code += ch;
    i += 1;
  }
  return { clean, code };
}

// Returns the comment-free single statement, or throws with a reason.
export function validateReadOnlySql(sql) {
  const scanned = scanSql(sql);
  const code = scanned.code.replace(/[;\s]+$/, '').trim();
  const clean = scanned.clean.replace(/[;\s]+$/, '').trim();
  if (!code) throw new Error('Empty query.');
  if (code.includes(';')) throw new Error('Only a single SQL statement is allowed.');
  if (!/^(select|with)\b/i.test(code)) throw new Error('Only SELECT or WITH queries are allowed.');
  // A backslash outside literals is never valid SQL and would start a psql meta-command.
  if (code.includes('\\')) throw new Error('Backslashes are not allowed outside string literals.');
  const forbidden = FORBIDDEN_SQL_RE.exec(code);
  if (forbidden) throw new Error(`Forbidden SQL keyword or function: ${forbidden[1].toUpperCase()}.`);
  return clean;
}

// Write scripts may hold several statements (a migration). Still refused: psql meta-commands,
// transaction control (the gateway owns BEGIN/COMMIT so the script stays atomic), role changes,
// and server-side file/program access.
const FORBIDDEN_WRITE_SQL = [
  [/\b(begin|rollback|savepoint|abort)\b|(?<!\bon\s+)\bcommit\b|\bstart\s+transaction\b|\bprepare\s+transaction\b/i, 'transaction control (the gateway wraps the script in one transaction)'],
  [/\b(create|alter|drop)\s+(role|user|group)\b|\bset\s+(session\s+)?role\b|\bset\s+session\s+authorization\b|\breset\s+role\b/i, 'role or user changes'],
  [/\balter\s+system\b/i, 'ALTER SYSTEM'],
  [/\b(copy|dblink\w*|lo_\w+|pg_read_file|pg_read_binary_file|pg_ls_dir|pg_stat_file|pg_file_write|pg_execute_server_program|pg_terminate_backend|pg_cancel_backend|pg_sleep\w*)\b/i, 'server-side file, program or session access'],
];

export function validateWriteSql(sql) {
  const scanned = scanSql(sql);
  const code = scanned.code.trim();
  const clean = scanned.clean.replace(/[;\s]+$/, '').trim();
  if (!code.replace(/[;\s]/g, '')) throw new Error('Empty script.');
  if (code.includes('\\')) throw new Error('Backslashes are not allowed outside string literals.');
  for (const [re, what] of FORBIDDEN_WRITE_SQL) {
    if (re.test(code)) throw new Error(`Not allowed in secure_sql_write: ${what}.`);
  }
  return clean;
}

// Write access is opt-in per env ("allowWrite": true), only on Kubernetes Postgres, never on an env
// whose name looks like production.
export function writableEnvs(config) {
  return Object.entries(config?.envs || {})
    .filter(([name, target]) => target?.allowWrite === true && target?.postgres && !/prod/i.test(name))
    .map(([name]) => name);
}

export function normalizeSqlLimit(limit) {
  const value = Number.isFinite(Number(limit)) && limit !== null && limit !== undefined
    ? Math.floor(Number(limit)) : SQL_DEFAULT_LIMIT;
  return Math.min(SQL_MAX_LIMIT, Math.max(1, value));
}

// Fetches one extra row so the caller can tell whether the result was capped.
export function wrapWithLimit(statement, limit) {
  return `SELECT * FROM (\n${statement}\n) AS q LIMIT ${normalizeSqlLimit(limit) + 1}`;
}

function cellText(value) {
  if (value === null || value === undefined) return 'NULL';
  const text = String(value).replace(/[\t\r\n]+/g, ' ');
  return text.length > SQL_MAX_CELL_CHARS ? `${text.slice(0, SQL_MAX_CELL_CHARS)}…[+${text.length - SQL_MAX_CELL_CHARS}]` : text;
}

export function formatMaskedRows(columns, rows, limit, masker) {
  const cap = normalizeSqlLimit(limit);
  const capped = rows.length > cap;
  const shown = rows.slice(0, cap);
  const header = columns.map((col) => cellText(masker.maskText(col))).join('\t');
  const lines = [header];
  let size = header.length;
  let cutByChars = 0;
  for (const row of shown) {
    const line = columns.map((col, index) => cellText(masker.maskValue(col, row[index]))).join('\t');
    if (size + line.length + 1 > SQL_MAX_OUTPUT_CHARS) { cutByChars += 1; continue; }
    size += line.length + 1;
    lines.push(line);
  }
  const footer = [`rows: ${shown.length - cutByChars}${capped ? ` (capped at ${cap})` : ''}`];
  if (cutByChars) footer.push(`${cutByChars} rows cut by the ${SQL_MAX_OUTPUT_CHARS}-char output limit`);
  return `${lines.join('\n')}\n\n${footer.join('; ')}`;
}

// ---------------------------------------------------------------------------------------------
// Log limiting.

export function limitLogLines(lines, { maxLines = 80, maxChars = 8000, maxLineChars = 600 } = {}) {
  const counts = new Map();
  const lastIndex = new Map();
  lines.forEach((line, index) => {
    counts.set(line, (counts.get(line) || 0) + 1);
    lastIndex.set(line, index);
  });
  const unique = [...lastIndex.entries()].sort((a, b) => a[1] - b[1]).map(([line]) => line);
  const kept = unique.slice(-maxLines);
  let truncatedLines = 0;
  const formatted = kept.map((line) => {
    let text = line;
    if (text.length > maxLineChars) {
      truncatedLines += 1;
      text = `${text.slice(0, maxLineChars)}…[+${text.length - maxLineChars} chars]`;
    }
    const count = counts.get(line);
    return count > 1 ? `[x${count}] ${text}` : text;
  });
  const out = [];
  let total = 0;
  for (let i = formatted.length - 1; i >= 0; i -= 1) {
    const size = formatted[i].length + 1;
    if (total + size > maxChars) break;
    total += size;
    out.unshift(formatted[i]);
  }
  return {
    lines: out,
    matched: lines.length,
    unique: unique.length,
    droppedByLines: unique.length - kept.length,
    droppedByChars: formatted.length - out.length,
    truncatedLines,
  };
}

export function formatLogSummary(result) {
  const notes = [`matched lines: ${result.matched}`, `unique after masking: ${result.unique}`, `shown: ${result.lines.length} (newest)`];
  const cut = result.droppedByLines + result.droppedByChars;
  if (cut) notes.push(`cut: ${cut} older unique lines (${result.droppedByLines} by the line cap, ${result.droppedByChars} by the char cap)`);
  if (result.truncatedLines) notes.push(`${result.truncatedLines} long lines truncated`);
  return `${result.lines.join('\n')}\n\n${notes.join('; ')}`;
}

// ---------------------------------------------------------------------------------------------
// Tool handlers.

const SAFE_ARG_RE = /^[A-Za-z0-9][A-Za-z0-9._\-/=,:!]*$/;
const SINCE_RE = /^(\d{1,6})([smh])$/;

function envConfig(config, env) {
  const envs = config?.envs || {};
  const entry = envs[env];
  if (!entry) {
    throw new Error(`Unknown env "${env}". Configured envs: ${Object.keys(envs).join(', ') || 'none'}.`);
  }
  return entry;
}

function notConfigured(env, fields) {
  return new Error(`Secure gateway env "${env}" is not configured: set ${fields.join(', ')} in `
    + `~/.config/helmdeck/${SECURE_SOURCES_FILE} (ask the user).`);
}

// Metabase when metabaseUrl + metabaseDatabaseId are set, else Kubernetes Postgres when a complete
// `postgres` block is set.
export function sqlBackendFor(env, target) {
  if (target.metabaseUrl && Number.isInteger(target.metabaseDatabaseId)) return 'metabase';
  if (target.postgres) {
    const missing = postgresMissingFields(target.postgres);
    if (!target.kubeContext) missing.push('kubeContext');
    if (!target.namespace) missing.push('namespace');
    if (missing.length) throw notConfigured(env, missing);
    return 'postgres';
  }
  const missing = [];
  if (!target.metabaseUrl) missing.push('metabaseUrl');
  if (!Number.isInteger(target.metabaseDatabaseId)) missing.push('metabaseDatabaseId');
  throw notConfigured(env, [`${missing.join(' and ')} (Metabase) or a "postgres" block (Kubernetes Postgres)`]);
}

export async function runSecureSql({ env, sql, limit }, {
  config, masker, getMetabaseSession, fetchImpl = fetch, runCommand, spawnImpl,
}) {
  const target = envConfig(config, env);
  const backend = sqlBackendFor(env, target);
  const statement = validateReadOnlySql(masker.rehydrate(sql, { sqlQuote: true }));
  if (backend === 'postgres') {
    let result;
    try {
      result = await runPostgresQuery({ target, sql: wrapWithLimit(statement, limit) }, { runCommand, spawnImpl });
    } catch (err) {
      throw new Error(String(err?.message || err));
    }
    return formatMaskedRows(result.columns, result.rows, limit, masker);
  }
  const sessionId = await getMetabaseSession?.(target.metabaseUrl);
  if (!sessionId) {
    throw new Error('No Metabase session found in the Helmdeck browser. Ask the user to sign in to Metabase in the '
      + 'Helmdeck browser, then retry.');
  }
  const base = String(target.metabaseUrl).replace(/\/+$/, '');
  const res = await fetchImpl(`${base}/api/dataset`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Metabase-Session': sessionId },
    body: JSON.stringify({
      database: target.metabaseDatabaseId,
      type: 'native',
      native: { query: wrapWithLimit(statement, limit) },
    }),
    signal: AbortSignal.timeout(SQL_TIMEOUT_MS),
  });
  const bodyText = await res.text();
  if (!res.ok) throw new Error(`Metabase HTTP ${res.status}: ${bodyText.slice(0, 500)}`);
  let body;
  try { body = JSON.parse(bodyText); } catch { throw new Error('Metabase returned a non-JSON response.'); }
  if (body?.status === 'failed' || body?.error) throw new Error(`Query failed: ${String(body.error || 'unknown error').slice(0, 800)}`);
  const columns = (body?.data?.cols || []).map((col) => String(col?.name ?? col?.display_name ?? ''));
  const rows = Array.isArray(body?.data?.rows) ? body.data.rows : [];
  return formatMaskedRows(columns, rows, limit, masker);
}

const WRITE_OUTPUT_MAX_CHARS = 8000;

export async function runSecureSqlWrite({ env, sql }, { config, masker, runCommand, spawnImpl }) {
  const target = envConfig(config, env);
  if (!writableEnvs(config).includes(env)) {
    throw new Error(`Writes are not enabled for env "${env}". Writable envs: ${writableEnvs(config).join(', ') || 'none'}. `
      + 'Only the user can enable them ("allowWrite": true on a dev/staging env with a postgres block).');
  }
  if (sqlBackendFor(env, target) !== 'postgres') throw new Error(`Env "${env}" has no Kubernetes Postgres backend.`);
  const script = validateWriteSql(masker.rehydrate(sql, { sqlQuote: true }));
  const { output } = await runPostgresQuery({ target, sql: script, write: true }, { runCommand, spawnImpl });
  const text = masker.maskText(output || '(no output)');
  const capped = text.length > WRITE_OUTPUT_MAX_CHARS ? `${text.slice(0, WRITE_OUTPUT_MAX_CHARS)}\n…[output truncated]` : text;
  return `Committed on ${env}.\n${capped}`;
}

function parseSince(since) {
  const value = String(since || '1h').trim();
  const match = SINCE_RE.exec(value);
  if (!match) throw new Error('since must look like 30s, 15m or 2h.');
  const seconds = Number(match[1]) * { s: 1, m: 60, h: 3600 }[match[2]];
  if (seconds < 1 || seconds > LOGS_MAX_SINCE_SECONDS) throw new Error('since must be between 1s and 72h.');
  return value;
}

function safeArg(name, value) {
  const text = String(value || '').trim();
  if (!SAFE_ARG_RE.test(text) || text.length > 200) throw new Error(`Invalid ${name}: only letters, digits and ._-/=,:! are allowed.`);
  return text;
}

export function buildKubectlLogsArgs({ kubeContext, namespace, selector, deployment, container, since, tail }) {
  if (!!selector === !!deployment) throw new Error('Pass exactly one of selector or deployment.');
  const count = tail === undefined || tail === null ? LOGS_DEFAULT_TAIL : Math.floor(Number(tail));
  if (!Number.isFinite(count) || count < 1 || count > LOGS_MAX_TAIL) throw new Error(`tail must be 1..${LOGS_MAX_TAIL}.`);
  const args = ['--context', safeArg('kubeContext', kubeContext), '--namespace', safeArg('namespace', namespace), 'logs'];
  if (selector) args.push('-l', safeArg('selector', selector), '--prefix=true', '--max-log-requests=20');
  else args.push(`deployment/${safeArg('deployment', deployment)}`);
  if (container) args.push('-c', safeArg('container', container));
  else args.push('--all-containers=true');
  args.push(`--since=${parseSince(since)}`, `--tail=${count}`);
  return args;
}

function defaultRunCommand(file, args, options) {
  return new Promise((resolve, reject) => {
    execFile(file, args, options, (err, stdout, stderr) => {
      if (err) {
        err.stderr = stderr;
        reject(err);
      } else resolve({ stdout, stderr });
    });
  });
}

function datadogSinceSeconds(since) {
  const match = /^(\d{1,6})([smhd])$/.exec(String(since || '1h').trim());
  const seconds = match ? Number(match[1]) * { s: 1, m: 60, h: 3600, d: 86400 }[match[2]] : NaN;
  if (!(seconds >= 1 && seconds <= DATADOG_MAX_SINCE_SECONDS)) throw new Error('since must look like 30m, 2h or 7d (max 15d).');
  return seconds;
}

// One Log Explorer event: { timestamp, service, status, message, custom: { ...log attributes } }.
function formatDatadogEvent(event) {
  const attrs = event || {};
  const extra = attrs.custom && typeof attrs.custom === 'object' && Object.keys(attrs.custom).length
    ? ` ${JSON.stringify(attrs.custom)}` : '';
  return `${attrs.timestamp || '-'} ${attrs.service || '-'} ${attrs.status || '-'} ${String(attrs.message ?? '')}${extra}`
    .replace(/\s*\n\s*/g, ' ');
}

// Datadog Log Explorer search (POST /api/v1/logs-analytics/list) with the Helmdeck browser session; the Helmdeck
// side merges this body into the UI's own list request. grep is a Datadog query.
async function runDatadogLogs(input, { target, masker, datadogFetch }) {
  const { env, deployment, selector, container, grep, regex, since, tail } = input;
  if (regex || selector || container) {
    throw new Error(`Env "${env}" reads logs from Datadog: pass grep as a Datadog query (e.g. service:pwe-svc "text") `
      + 'and optionally deployment as the Datadog service; regex, selector and container are not supported.');
  }
  if (!datadogFetch) throw new Error('Datadog logs are not available in this Helmdeck build.');
  const query = masker.rehydrate(String(grep || '')).trim();
  if (!query) throw new Error('grep is required: filter the logs to what you need.');
  const seconds = datadogSinceSeconds(since);
  const limit = tail ? Math.min(Math.floor(Number(tail)), DATADOG_MAX_PAGE) : DATADOG_DEFAULT_PAGE;
  const url = new URL('/api/v1/logs-analytics/list?type=logs', target.datadogUrl);
  const now = Date.now();
  const body = {
    list: {
      search: { query: deployment ? `service:${safeArg('deployment', deployment)} ${query}` : query },
      time: { from: now - seconds * 1000, to: now },
      limit,
    },
  };
  const signIn = `Ask the user to sign in to ${url.origin} in the Helmdeck browser, then retry.`;
  let res;
  try {
    res = await datadogFetch(url.toString(), {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(DATADOG_TIMEOUT_MS),
    });
  } catch (err) {
    throw new Error(`Datadog request failed: ${err?.message || err}`);
  }
  const bodyText = await res.text();
  if (res.status === 401 || res.status === 403) throw new Error(`Datadog HTTP ${res.status} (${bodyText.slice(0, 300)}): no valid Datadog session. ${signIn}`);
  if (!res.ok) throw new Error(`Datadog HTTP ${res.status}: ${bodyText.slice(0, 500)}`);
  let parsed;
  try { parsed = JSON.parse(bodyText); } catch { throw new Error(`Datadog returned a non-JSON response (probably the login page). ${signIn}`); }
  const events = Array.isArray(parsed?.result?.events) ? parsed.result.events : [];
  if (!events.length) return 'No matching log lines.';
  const lines = events.reverse().map((event) => masker.maskText(formatDatadogEvent(event?.event)));
  return formatLogSummary(limitLogLines(lines, { maxLineChars: 1500 }));
}

export async function runSecureLogs(input, { config, masker, runCommand = defaultRunCommand, datadogFetch }) {
  const { env, namespace, selector, deployment, container, grep, regex = false, since, tail } = input;
  const target = envConfig(config, env);
  if (!target.kubeContext && target.datadogUrl) return runDatadogLogs(input, { target, masker, datadogFetch });
  const missing = [];
  if (!target.kubeContext) missing.push('kubeContext (or datadogUrl for Datadog logs)');
  if (!namespace && !target.namespace) missing.push('namespace');
  if (missing.length) throw notConfigured(env, missing);
  const pattern = masker.rehydrate(String(grep || ''));
  if (!pattern.trim()) throw new Error('grep is required: filter the logs to what you need.');
  let matches;
  if (regex) {
    if (pattern.length > 200) throw new Error('grep regex is too long (max 200 chars).');
    let re;
    try { re = new RegExp(pattern, 'i'); } catch { throw new Error('grep is not a valid regular expression.'); }
    matches = (line) => re.test(line);
  } else {
    const needle = pattern.toLowerCase();
    matches = (line) => line.toLowerCase().includes(needle);
  }
  const args = buildKubectlLogsArgs({
    kubeContext: target.kubeContext,
    namespace: namespace || target.namespace,
    selector,
    deployment,
    container,
    since,
    tail,
  });
  let stdout;
  try {
    ({ stdout } = await runCommand('kubectl', args, { timeout: LOGS_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024 }));
  } catch (err) {
    const detail = String(err?.stderr || err?.message || err).trim().slice(0, 800);
    throw new Error(`kubectl logs failed: ${detail}`);
  }
  const lines = String(stdout || '').split('\n').filter((line) => line.trim() && matches(line));
  if (!lines.length) return 'No matching log lines.';
  return formatLogSummary(limitLogLines(lines.map((line) => masker.maskText(line))));
}

// ---------------------------------------------------------------------------------------------
// MCP server + per-session gateway.

function secureGatewayTools(options) {
  const { config, masker } = options;
  const guarded = (fn) => async (args) => {
    try {
      return { text: masker.maskText(await fn(args)) };
    } catch (err) {
      return { text: masker.maskText(`Error: ${err?.message || err}`), error: true };
    }
  };
  const envNames = Object.keys(config?.envs || {}).join(', ') || 'none';
  const tools = [
    {
      name: 'secure_sql',
      description:
        `Run a read-only SQL query (single SELECT/WITH, PostgreSQL). Dev and staging run through Kubernetes Postgres (read-only transaction), prod through Metabase. Output is masked and capped (default ${SQL_DEFAULT_LIMIT} rows, max ${SQL_MAX_LIMIT}). Pass masked tokens like '<IBAN_1>' inside quotes to filter by them. Envs: ${envNames}.`,
      schema: {
        env: z.string(),
        sql: z.string(),
        limit: z.number().int().min(1).max(SQL_MAX_LIMIT).optional(),
      },
      run: guarded((args) => runSecureSql(args, options)),
    },
    {
      name: 'secure_logs',
      description:
        `Read logs filtered by grep, masked, deduplicated ([xN]) and capped to the newest 80 lines / 8000 chars. Envs with a kubeContext use kubectl logs: pass exactly one of selector (label selector, e.g. app=payments) or deployment. Envs with only a datadogUrl (prod) use Datadog: grep is a Datadog query, deployment (optional) is the Datadog service. Envs: ${envNames}.`,
      schema: {
        env: z.string(),
        grep: z.string().min(1).describe('kubectl: literal substring (case-insensitive) or a regex when regex=true. Datadog: a Datadog query, e.g. "some text" @attr:value. Tokens like <EMAIL_1> are allowed.'),
        regex: z.boolean().optional(),
        namespace: z.string().optional(),
        selector: z.string().optional(),
        deployment: z.string().optional(),
        container: z.string().optional(),
        since: z.string().optional().describe('Time window like 30m or 2h (max 72h). Datadog also accepts days, max 15d (e.g. 7d). Default 1h.'),
        tail: z.number().int().min(1).max(LOGS_MAX_TAIL).optional().describe(`kubectl: lines per container read before filtering, default ${LOGS_DEFAULT_TAIL}. Datadog: newest events fetched, default ${DATADOG_DEFAULT_PAGE}, max ${DATADOG_MAX_PAGE}.`),
      },
      run: guarded((args) => runSecureLogs(args, options)),
    },
  ];
  const writable = writableEnvs(config);
  if (writable.length) {
    tools.push({
      name: 'secure_sql_write',
      readOnly: false,
      description:
        `Run a write SQL script (INSERT/UPDATE/DELETE, DDL, a migration; several statements allowed) on a non-prod env through Kubernetes Postgres. The whole script runs in one transaction: it commits only if every statement succeeds. Do not add BEGIN/COMMIT. Credentials stay in Helmdeck. Output (command tags, RETURNING rows, errors) is masked; masked tokens like '<EMAIL_1>' inside quotes are replaced with real values. Writable envs: ${writable.join(', ')}.`,
      schema: {
        env: z.enum(writable),
        sql: z.string().min(1),
      },
      run: guarded((args) => runSecureSqlWrite(args, options)),
    });
  }
  return tools;
}

function secureGatewayMcp(config, tools) {
  const envNames = Object.keys(config?.envs || {}).join(', ') || 'none';
  return createSdkMcpServer({
    name: 'deck-secure',
    version: '1.0.0',
    instructions: `${SECURE_GATEWAY_PROMPT}\nConfigured envs: ${envNames}.`,
    tools: tools.map(({ name, description, schema, run, readOnly = true }) => tool(
      name, description, schema,
      async (args) => {
        const { text, error } = await run(args);
        return { content: [{ type: 'text', text }], ...(error ? { isError: true } : {}) };
      },
      { annotations: readOnly ? { readOnlyHint: true } : { readOnlyHint: false, destructiveHint: true } },
    )),
  });
}

export function createSecureGatewayMcp(options) {
  return secureGatewayMcp(options.config, secureGatewayTools(options));
}

// Returns null for projects without a secure-sources entry; otherwise one gateway per session so
// pseudonym tokens stay stable for the whole conversation.
export function createSecureGateway({
  projectId, configDir, getMetabaseSession, datadogFetch, currentBrowserUrl, fetchImpl, runCommand, spawnImpl,
}) {
  const config = projectGatewayConfig(loadSecureSources(configDir), projectId);
  if (!config) return null;
  const masker = createMasker();
  const tools = secureGatewayTools({ config, masker, getMetabaseSession, datadogFetch, fetchImpl, runCommand, spawnImpl });
  const guard = { metabaseHosts: protectedHostsOf(config), currentBrowserUrl };
  return {
    prompt: SECURE_GATEWAY_PROMPT,
    preToolUse: createSecureToolGuard(guard),
    checkTool: (name, args) => secureToolDecision(name, args, {
      metabaseHosts: guard.metabaseHosts,
      browserUrl: currentBrowserUrl?.(),
    }),
    createMcp: () => secureGatewayMcp(config, tools),
    codexTools: tools.map(({ name, description, schema, run }) => {
      const validator = z.object(schema);
      return {
        name,
        description,
        inputSchema: z.toJSONSchema(validator, { io: 'input' }),
        run: (args) => {
          const parsed = validator.safeParse(args);
          return parsed.success ? run(parsed.data) : { text: 'Invalid secure gateway tool arguments.', error: true };
        },
      };
    }),
  };
}
