import { DatabaseSync } from 'node:sqlite';
import { dirname, join } from 'node:path';
import { mkdirSync } from 'node:fs';

let db = null;

export function initLocalDb(userDataDir) {
  const file = join(userDataDir, 'deck.sqlite');
  mkdirSync(dirname(file), { recursive: true });
  db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    CREATE TABLE IF NOT EXISTS cache (
      namespace TEXT NOT NULL,
      key TEXT NOT NULL,
      payload TEXT NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (namespace, key)
    );
    CREATE INDEX IF NOT EXISTS idx_cache_updated ON cache(namespace, updated_at);
    CREATE TABLE IF NOT EXISTS remote_events (
      project_id TEXT NOT NULL,
      sequence INTEGER NOT NULL,
      event_id TEXT NOT NULL UNIQUE,
      event TEXT NOT NULL,
      payload TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (project_id, sequence)
    );
    CREATE INDEX IF NOT EXISTS idx_remote_events_created ON remote_events(created_at);
    CREATE TABLE IF NOT EXISTS remote_event_acks (
      device_id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      sequence INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (device_id, project_id)
    );
  `);
  return db;
}

function ensureDb() {
  if (!db) throw new Error('Local database is not initialized');
  return db;
}

function requiredText(value, name) {
  if (typeof value !== 'string' || value.length === 0) {
    throw new TypeError(`${name} must be a non-empty string`);
  }
  return value;
}

function finiteInteger(value, name) {
  const number = Number(value);
  if (!Number.isFinite(number)) throw new TypeError(`${name} must be a finite number`);
  return Math.trunc(number);
}

// Electron's bundled node:sqlite converts bound strings through node::Utf8Value.
// Keeping arbitrary JSON out of that native conversion path avoids a fatal
// assertion observed with long-lived session payloads. SQLite accepts Buffer as
// a BLOB even in TEXT-affinity columns, and existing TEXT rows remain readable.
function encodeJson(value) {
  const serialized = JSON.stringify(value ?? null);
  return Buffer.from(typeof serialized === 'string' ? serialized : 'null', 'utf8');
}

function decodeJson(value) {
  const text = ArrayBuffer.isView(value)
    ? Buffer.from(value.buffer, value.byteOffset, value.byteLength).toString('utf8')
    : value;
  return JSON.parse(text);
}

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (!value || typeof value !== 'object') return value;
  return Object.keys(value)
    .sort()
    .reduce((acc, key) => {
      acc[key] = stable(value[key]);
      return acc;
    }, {});
}

export function cacheKey(parts = {}) {
  return JSON.stringify(stable(parts));
}

export function getCache(namespace, key) {
  const row = ensureDb()
    .prepare('SELECT payload, updated_at FROM cache WHERE namespace = ? AND key = ?')
    .get(requiredText(namespace, 'namespace'), requiredText(key, 'key'));
  if (!row) return null;
  try {
    return { payload: decodeJson(row.payload), updatedAt: row.updated_at };
  } catch {
    return null;
  }
}

export function setCache(namespace, key, payload, updatedAt = Date.now()) {
  const timestamp = finiteInteger(updatedAt, 'updatedAt');
  ensureDb()
    .prepare('INSERT OR REPLACE INTO cache(namespace, key, payload, updated_at) VALUES (?, ?, ?, ?)')
    .run(
      requiredText(namespace, 'namespace'),
      requiredText(key, 'key'),
      encodeJson(payload),
      timestamp,
    );
  return { ok: true, updatedAt: timestamp };
}

export function deleteCache(namespace, key) {
  ensureDb()
    .prepare('DELETE FROM cache WHERE namespace = ? AND key = ?')
    .run(requiredText(namespace, 'namespace'), requiredText(key, 'key'));
  return { ok: true };
}

export function reviewCacheKey(dir, sel = null) {
  return cacheKey({ dir: dir || '', sel: sel || null });
}

const REMOTE_EVENT_RETENTION = 10_000;
const REMOTE_EVENT_BATCH_LIMIT = 500;
const REMOTE_EVENT_BATCH_BYTES = 512 * 1024;

export function appendRemoteEvent(projectId, event, payload, createdAt = Date.now()) {
  const database = ensureDb();
  const project = requiredText(projectId, 'projectId');
  const eventName = requiredText(event, 'event');
  const timestamp = finiteInteger(createdAt, 'createdAt');
  const row = database
    .prepare('SELECT COALESCE(MAX(sequence), 0) AS sequence FROM remote_events WHERE project_id = ?')
    .get(project);
  const sequence = Number(row?.sequence || 0) + 1;
  const eventId = `${project}:${sequence}`;
  database
    .prepare(`
      INSERT INTO remote_events(project_id, sequence, event_id, event, payload, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `)
    .run(project, sequence, eventId, eventName, encodeJson(payload), timestamp);
  if (sequence > REMOTE_EVENT_RETENTION) {
    database
      .prepare('DELETE FROM remote_events WHERE project_id = ? AND sequence <= ?')
      .run(project, sequence - REMOTE_EVENT_RETENTION);
  }
  return { projectId: project, sequence, eventId, event: eventName, data: payload, createdAt: timestamp };
}

export function remoteEventHead(projectId) {
  const project = requiredText(projectId, 'projectId');
  const row = ensureDb()
    .prepare('SELECT COALESCE(MAX(sequence), 0) AS sequence FROM remote_events WHERE project_id = ?')
    .get(project);
  return Number(row?.sequence || 0);
}

export function remoteEventsAfter(projectId, afterSequence = 0, {
  limit = REMOTE_EVENT_BATCH_LIMIT,
  maxBytes = REMOTE_EVENT_BATCH_BYTES,
} = {}) {
  const database = ensureDb();
  const project = requiredText(projectId, 'projectId');
  const bounds = database
    .prepare(`
      SELECT COALESCE(MIN(sequence), 0) AS earliest, COALESCE(MAX(sequence), 0) AS head
      FROM remote_events WHERE project_id = ?
    `)
    .get(project);
  const earliest = Number(bounds?.earliest || 0);
  const head = Number(bounds?.head || 0);
  const after = Math.max(0, Number(afterSequence) || 0);
  const resetRequired = after > head || (earliest > 0 && earliest > after + 1);
  if (resetRequired || head === 0 || after >= head) {
    return { events: [], earliestSequence: earliest, headSequence: head, resetRequired, hasMore: false };
  }

  const rows = database
    .prepare(`
      SELECT sequence, event_id, event, payload, created_at
      FROM remote_events
      WHERE project_id = ? AND sequence > ?
      ORDER BY sequence ASC
      LIMIT ?
    `)
    .all(project, after, Math.max(1, Math.min(Number(limit) || REMOTE_EVENT_BATCH_LIMIT, REMOTE_EVENT_BATCH_LIMIT)));
  const events = [];
  let bytes = 2;
  for (const row of rows) {
    const rowBytes = Buffer.byteLength(row.payload, 'utf8') + 160;
    if (events.length && bytes + rowBytes > maxBytes) break;
    let data = null;
    try { data = decodeJson(row.payload); } catch { data = null; }
    events.push({
      projectId: project,
      sequence: Number(row.sequence),
      eventId: row.event_id,
      event: row.event,
      data,
      createdAt: Number(row.created_at),
    });
    bytes += rowBytes;
  }
  const lastSequence = events.at(-1)?.sequence ?? after;
  return {
    events,
    earliestSequence: earliest,
    headSequence: head,
    resetRequired: false,
    hasMore: lastSequence < head,
  };
}

export function acknowledgeRemoteEvents(deviceId, projectId, sequence, updatedAt = Date.now()) {
  const applied = Math.max(0, Number(sequence) || 0);
  const device = requiredText(deviceId, 'deviceId');
  const project = requiredText(projectId, 'projectId');
  const timestamp = finiteInteger(updatedAt, 'updatedAt');
  ensureDb()
    .prepare(`
      INSERT INTO remote_event_acks(device_id, project_id, sequence, updated_at)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(device_id, project_id) DO UPDATE SET
        sequence = MAX(remote_event_acks.sequence, excluded.sequence),
        updated_at = excluded.updated_at
    `)
    .run(device, project, applied, timestamp);
  return { ok: true, sequence: remoteEventAck(device, project) };
}

export function remoteEventAck(deviceId, projectId) {
  const device = requiredText(deviceId, 'deviceId');
  const project = requiredText(projectId, 'projectId');
  const row = ensureDb()
    .prepare('SELECT sequence FROM remote_event_acks WHERE device_id = ? AND project_id = ?')
    .get(device, project);
  return Number(row?.sequence || 0);
}
