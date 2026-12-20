import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';

// Per-project topic files: <baseDir>/<projectId>/<topicId>.json plus _classified.json.
// A topic stores references to chat messages ({ts, h, cls}); message text never lands here.

const PROJECT_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const TOPIC_ID_RE = /^[a-z0-9-]{1,80}$/;
const HASH_RE = /^[0-9a-f]{8}$/;
const KINDS = new Set(['ticket', 'incident', 'custom']);
const CLASSIFIED_FILE = '_classified.json';
export const MAX_REFS = 2000;
export const MAX_CLASSIFIED = 5000;

export function slugify(value) {
  const slug = String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/g, '');
  return slug || 'topic';
}

export function normalizeKey(key) {
  return String(key || '').trim().replace(/\s+/g, ' ').toUpperCase();
}

function normalizeTitle(title) {
  return String(title || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function assertProjectId(projectId) {
  if (typeof projectId !== 'string' || !PROJECT_ID_RE.test(projectId)) throw new Error('Invalid project id');
  return projectId;
}

function assertTopicId(topicId) {
  if (typeof topicId !== 'string' || !TOPIC_ID_RE.test(topicId)) throw new Error('Invalid topic id');
  return topicId;
}

function cleanRef(ref) {
  if (!ref || typeof ref !== 'object') return null;
  const h = String(ref.h || '').toLowerCase();
  if (!HASH_RE.test(h)) return null;
  const cls = ref.cls === 'assistant' ? 'assistant' : 'user';
  const ts = Number.isFinite(ref.ts) && ref.ts > 0 ? Math.floor(ref.ts) : 0;
  return { ts, h, cls };
}

// Same message when the hash matches and the timestamps agree, or one side has no timestamp.
function sameRef(a, b) {
  return a.h === b.h && (a.ts === b.ts || !a.ts || !b.ts);
}

export function createTopicStore(baseDir) {
  const locks = new Map();

  // Read-modify-write sections of one project never interleave.
  function locked(projectId, fn) {
    const prev = locks.get(projectId) || Promise.resolve();
    const run = prev.then(fn, fn);
    const tail = run.catch(() => {});
    locks.set(projectId, tail);
    tail.then(() => { if (locks.get(projectId) === tail) locks.delete(projectId); });
    return run;
  }

  const projectDir = (projectId) => join(baseDir, assertProjectId(projectId));
  const topicFile = (projectId, topicId) => join(projectDir(projectId), `${assertTopicId(topicId)}.json`);

  async function writeJson(file, value) {
    await mkdir(join(file, '..'), { recursive: true, mode: 0o700 });
    const tmp = `${file}.${process.pid}.${randomBytes(3).toString('hex')}.tmp`;
    try {
      await writeFile(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
      await rename(tmp, file);
    } finally {
      await rm(tmp, { force: true });
    }
  }

  async function readJson(file) {
    try {
      return JSON.parse(await readFile(file, 'utf8'));
    } catch (error) {
      if (error?.code === 'ENOENT' || error instanceof SyntaxError) return null;
      throw error;
    }
  }

  async function readAll(projectId) {
    const dir = projectDir(projectId);
    let names;
    try {
      names = await readdir(dir);
    } catch (error) {
      if (error?.code === 'ENOENT') return [];
      throw error;
    }
    const topics = [];
    for (const name of names) {
      if (!name.endsWith('.json') || name.startsWith('_')) continue;
      const topic = await readJson(join(dir, name));
      if (topic && typeof topic.id === 'string' && TOPIC_ID_RE.test(topic.id) && Array.isArray(topic.refs)) topics.push(topic);
    }
    topics.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    return topics;
  }

  async function readTopic(projectId, topicId) {
    const topic = await readJson(topicFile(projectId, topicId));
    return topic && Array.isArray(topic.refs) ? topic : null;
  }

  async function listTopics(projectId) {
    assertProjectId(projectId);
    return readAll(projectId);
  }

  async function createTopic(projectId, input = {}) {
    assertProjectId(projectId);
    return locked(projectId, async () => {
      const key = String(input.key || '').trim().replace(/\s+/g, ' ');
      const title = String(input.title || '').trim().replace(/\s+/g, ' ') || key;
      if (!title) throw new Error('Topic title is required');
      const kind = KINDS.has(input.kind) ? input.kind : 'incident';
      const existing = await readAll(projectId);
      const sameKey = normalizeKey(key);
      const found = existing.find((topic) => (sameKey
        ? normalizeKey(topic.key) === sameKey
        : !normalizeKey(topic.key) && normalizeTitle(topic.title) === normalizeTitle(title)));
      if (found) return found;
      const now = Date.now();
      const topic = {
        id: `${slugify(key || title)}-${randomBytes(3).toString('hex')}`,
        key, title: title.slice(0, 120), kind,
        prompt: String(input.prompt || '').slice(0, 4000),
        createdAt: now, updatedAt: now, refs: [],
      };
      await writeJson(topicFile(projectId, topic.id), topic);
      return topic;
    });
  }

  async function updateTopic(projectId, topicId, patch = {}) {
    assertProjectId(projectId);
    assertTopicId(topicId);
    return locked(projectId, async () => {
      const topic = await readTopic(projectId, topicId);
      if (!topic) return null;
      if (typeof patch.title === 'string' && patch.title.trim()) topic.title = patch.title.trim().replace(/\s+/g, ' ').slice(0, 120);
      if (typeof patch.prompt === 'string') topic.prompt = patch.prompt.slice(0, 4000);
      topic.updatedAt = Date.now();
      await writeJson(topicFile(projectId, topicId), topic);
      return topic;
    });
  }

  async function deleteTopic(projectId, topicId) {
    assertProjectId(projectId);
    assertTopicId(topicId);
    return locked(projectId, async () => {
      await rm(topicFile(projectId, topicId), { force: true });
      return true;
    });
  }

  async function addRefs(projectId, topicId, refs) {
    assertProjectId(projectId);
    assertTopicId(topicId);
    return locked(projectId, async () => {
      const topic = await readTopic(projectId, topicId);
      if (!topic) return null;
      const merged = topic.refs.map(cleanRef).filter(Boolean);
      let added = 0;
      for (const raw of Array.isArray(refs) ? refs : []) {
        const ref = cleanRef(raw);
        if (!ref) continue;
        const index = merged.findIndex((other) => sameRef(other, ref));
        if (index >= 0) {
          // Upgrade a timestamp-less reference once the real timestamp is known.
          if (!merged[index].ts && ref.ts) { merged[index] = { ...merged[index], ts: ref.ts }; added += 1; }
          continue;
        }
        merged.push(ref);
        added += 1;
      }
      if (!added) return topic;
      topic.refs = merged.slice(-MAX_REFS);
      topic.updatedAt = Date.now();
      await writeJson(topicFile(projectId, topicId), topic);
      return topic;
    });
  }

  async function readClassified(projectId) {
    const list = await readJson(join(projectDir(projectId), CLASSIFIED_FILE));
    return Array.isArray(list) ? list.filter((h) => typeof h === 'string' && HASH_RE.test(h)) : [];
  }

  async function classifiedSet(projectId) {
    assertProjectId(projectId);
    return new Set(await readClassified(projectId));
  }

  async function markClassified(projectId, hashes) {
    assertProjectId(projectId);
    return locked(projectId, async () => {
      const current = await readClassified(projectId);
      const known = new Set(current);
      let changed = false;
      for (const hash of Array.isArray(hashes) ? hashes : []) {
        if (typeof hash !== 'string' || !HASH_RE.test(hash) || known.has(hash)) continue;
        known.add(hash);
        current.push(hash);
        changed = true;
      }
      if (!changed) return current.length;
      const next = current.slice(-MAX_CLASSIFIED);
      await writeJson(join(projectDir(projectId), CLASSIFIED_FILE), next);
      return next.length;
    });
  }

  return { listTopics, createTopic, updateTopic, deleteTopic, addRefs, classifiedSet, markClassified };
}
