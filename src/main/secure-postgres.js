// Postgres backend for the secure data gateway: runs an already validated, row-capped, read-only
// query (or, in write mode, a validated script in one transaction) through a temporary
// `kubectl port-forward`. Credentials are read
// from the Kubernetes secret inside this module only. They are never returned, logged or included
// in error text.
import { execFile, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';

const PORT_FORWARD_TIMEOUT_MS = 15_000;
const SECRET_TIMEOUT_MS = 15_000;
const PSQL_TIMEOUT_MS = 40_000;
const STATEMENT_TIMEOUT_MS = 30_000;
// Writes (migrations, CREATE INDEX) may run longer than a read query.
const WRITE_STATEMENT_TIMEOUT_MS = 120_000;
const WRITE_PSQL_TIMEOUT_MS = 135_000;
const SAFE_ARG_RE = /^[A-Za-z0-9][A-Za-z0-9._\-/=,:!]*$/;
const FORWARD_RE = /Forwarding from 127\.0\.0\.1:(\d+)/;

export function postgresMissingFields(pg) {
  if (!pg || typeof pg !== 'object') return ['postgres'];
  const missing = [];
  if (!pg.service) missing.push('postgres.service');
  if (!Number.isInteger(pg.port)) missing.push('postgres.port');
  if (!pg.database) missing.push('postgres.database');
  if (!pg.user && !pg.userKey) missing.push('postgres.user or postgres.userKey');
  if (!pg.secret) missing.push('postgres.secret');
  if (!pg.passwordKey) missing.push('postgres.passwordKey');
  return missing;
}

function safeArg(name, value) {
  const text = String(value || '').trim();
  if (!SAFE_ARG_RE.test(text) || text.length > 200) throw new Error(`Invalid ${name}: only letters, digits and ._-/=,:! are allowed.`);
  return text;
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

// Minimal RFC 4180 parser for `psql --csv`: quoted fields, doubled quotes, commas and line breaks
// inside quotes. A field equal to `nullValue` (a random marker set with `-P null=`) becomes null.
export function parseCsv(text, { nullValue = null } = {}) {
  const src = String(text ?? '');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  const endField = () => {
    row.push(nullValue !== null && field === nullValue ? null : field);
    field = '';
  };
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') { field += '"'; i += 1; } else inQuotes = false;
      } else field += ch;
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      endField();
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i += 1;
      endField();
      rows.push(row);
      row = [];
    } else field += ch;
  }
  if (inQuotes) throw new Error('Malformed CSV: unterminated quoted field.');
  if (field !== '' || row.length) {
    endField();
    rows.push(row);
  }
  return rows;
}

async function readSecretKey(runCommand, { kubeContext, namespace, secret, key }) {
  const path = safeArg('secret key', key).replace(/\./g, '\\.');
  const args = [
    '--context', safeArg('kubeContext', kubeContext), '--namespace', safeArg('namespace', namespace),
    'get', 'secret', safeArg('secret', secret), '-o', `jsonpath={.data.${path}}`,
  ];
  const { stdout } = await runCommand('kubectl', args, { timeout: SECRET_TIMEOUT_MS, maxBuffer: 1024 * 1024 });
  const encoded = String(stdout || '').trim();
  if (!encoded) throw new Error(`secret ${secret} has no key ${key}`);
  return { value: Buffer.from(encoded, 'base64').toString('utf8'), encoded };
}

// Starts `kubectl port-forward` on a free local port and resolves once it reports the port.
export function openPortForward({ kubeContext, namespace, service, port }, { spawnImpl = spawn, timeoutMs = PORT_FORWARD_TIMEOUT_MS } = {}) {
  const args = [
    '--context', safeArg('kubeContext', kubeContext), '--namespace', safeArg('namespace', namespace),
    'port-forward', '--address', '127.0.0.1', `svc/${safeArg('service', service)}`, `:${Number(port)}`,
  ];
  return new Promise((resolve, reject) => {
    const child = spawnImpl('kubectl', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    let settled = false;
    const close = () => { try { child.kill('SIGTERM'); } catch { /* already gone */ } };
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };
    const timer = setTimeout(() => {
      close();
      finish(reject, new Error(`kubectl port-forward was not ready after ${Math.round(timeoutMs / 1000)}s: ${err.trim().slice(0, 400) || 'no output'}`));
    }, timeoutMs);
    child.stdout?.on('data', (chunk) => {
      out = (out + chunk).slice(-4000);
      const match = FORWARD_RE.exec(out);
      if (match) finish(resolve, { port: Number(match[1]), close });
    });
    child.stderr?.on('data', (chunk) => { err = (err + chunk).slice(-4000); });
    child.on('error', (e) => finish(reject, new Error(`kubectl port-forward failed to start: ${e?.message || e}`)));
    child.on('exit', (code) => {
      finish(reject, new Error(`kubectl port-forward exited (code ${code}): ${err.trim().slice(0, 400) || 'no output'}`));
    });
  });
}

// Read mode: READ ONLY transaction, always rolled back, quiet CSV output for parsing.
// Write mode: one read-write transaction that commits only when every statement succeeds
// (ON_ERROR_STOP exits before COMMIT, and the server rolls back on disconnect). Not quiet, so
// command tags like "INSERT 0 3" are reported.
export function buildPsqlArgs({ port, user, database, sql, nonce, write = false }) {
  return [
    '-X', ...(write ? [] : ['-q']), '-v', 'ON_ERROR_STOP=1', '--csv', '-P', `null=NULL_${nonce}`,
    '-h', '127.0.0.1', '-p', String(port), '-U', user, '-d', database,
    '-c', write ? 'BEGIN' : 'BEGIN TRANSACTION READ ONLY',
    '-c', `SET LOCAL statement_timeout = ${write ? WRITE_STATEMENT_TIMEOUT_MS : STATEMENT_TIMEOUT_MS}`,
    '-c', `\\echo DECK_BEGIN_${nonce}`,
    '-c', sql,
    '-c', `\\echo DECK_END_${nonce}`,
    '-c', write ? 'COMMIT' : 'ROLLBACK',
  ];
}

// Read mode returns { columns, rows } with every cell as a string or null; `sql` must already be
// validated and wrapped with a row cap by the caller. Write mode returns { output }: the raw psql
// text of the script (command tags and any RETURNING rows); the caller masks it.
export async function runPostgresQuery({ target, sql, write = false }, { runCommand = defaultRunCommand, spawnImpl = spawn } = {}) {
  const pg = target?.postgres;
  const secrets = [];
  const scrub = (text) => {
    let out = String(text ?? '');
    for (const secret of [...secrets].sort((a, b) => b.length - a.length)) {
      if (secret && out.includes(secret)) out = out.split(secret).join('<redacted>');
    }
    return out;
  };
  let stage = 'reading credentials';
  let forward = null;
  try {
    const source = { kubeContext: target.kubeContext, namespace: target.namespace, secret: pg.secret };
    let user = pg.user;
    if (!user) {
      const read = await readSecretKey(runCommand, { ...source, key: pg.userKey });
      secrets.push(read.value, read.encoded);
      user = read.value;
    }
    const pass = await readSecretKey(runCommand, { ...source, key: pg.passwordKey });
    secrets.push(pass.value, pass.encoded);

    stage = 'port-forward';
    forward = await openPortForward(
      { kubeContext: target.kubeContext, namespace: target.namespace, service: pg.service, port: pg.port },
      { spawnImpl },
    );

    stage = 'psql';
    const nonce = randomBytes(8).toString('hex');
    const { stdout } = await runCommand('psql', buildPsqlArgs({
      port: forward.port, user, database: pg.database, sql, nonce, write,
    }), {
      timeout: write ? WRITE_PSQL_TIMEOUT_MS : PSQL_TIMEOUT_MS,
      maxBuffer: 64 * 1024 * 1024,
      env: {
        ...process.env,
        PGPASSWORD: pass.value,
        PGCONNECT_TIMEOUT: '10',
        PGOPTIONS: write
          ? `-c statement_timeout=${WRITE_STATEMENT_TIMEOUT_MS}`
          : `-c default_transaction_read_only=on -c statement_timeout=${STATEMENT_TIMEOUT_MS}`,
      },
    });

    const text = String(stdout || '');
    const startMarker = `DECK_BEGIN_${nonce}\n`;
    const start = text.indexOf(startMarker);
    const end = text.lastIndexOf(`DECK_END_${nonce}`);
    if (start === -1 || end < start) throw new Error('psql returned no result');
    if (write) return { output: scrub(text.slice(start + startMarker.length, end)).trim() };
    const records = parseCsv(text.slice(start + startMarker.length, end), { nullValue: `NULL_${nonce}` });
    if (!records.length) throw new Error('psql returned no result header');
    return { columns: records[0].map((name) => String(name ?? '')), rows: records.slice(1) };
  } catch (err) {
    const detail = String(err?.stderr || err?.message || err).trim();
    throw new Error(`Postgres query failed while ${stage}: ${scrub(detail).slice(0, 800)}`);
  } finally {
    forward?.close();
  }
}
