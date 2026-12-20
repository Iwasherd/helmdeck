// Knowledge Base: scalable entry store with COLLECTIONS.
// Each collection is a separate file (kb-<name>.json; default → knowledge.json),
// loaded lazily and kept in memory (safe for parallel workers).
// Hybrid search: keyword + semantics over CHUNKS (more accurate on long entries).
import { app } from 'electron';
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { embed, embeddingsAvailable, cosine } from './embeddings.js';

const DEFAULT = 'default';
const EMB_MODEL = 'bge-small-en-v1.5'; // version marker: model change → recompute embeddings
const BGE_QUERY_PREFIX = 'Represent this sentence for searching relevant passages: ';
const dir = () => app.getPath('userData');
const fileFor = (c) => join(dir(), c === DEFAULT ? 'knowledge.json' : `kb-${c.replace(/[^a-z0-9_-]/gi, '_')}.json`);

const cols = new Map(); // collection -> { entries, timer }
function col(c0) {
  const c = c0 || DEFAULT;
  if (!cols.has(c)) {
    let entries = [];
    try { entries = JSON.parse(readFileSync(fileFor(c), 'utf8')).entries || []; } catch { entries = []; }
    cols.set(c, { entries, timer: null });
    if (migrate(entries, c)) persist(c); // old format → new
  }
  return cols.get(c);
}
// Migrating old entries: set collection, drop the obsolete single-vector
function migrate(entries, c) {
  let changed = false;
  for (const e of entries) {
    if (!e.collection) { e.collection = c; changed = true; }
    if ('embedding' in e) { delete e.embedding; e.chunks = null; e.embModel = null; changed = true; }
  }
  return changed;
}
function persist(c) {
  const st = cols.get(c);
  if (!st) return;
  clearTimeout(st.timer);
  st.timer = setTimeout(() => {
    try { mkdirSync(dir(), { recursive: true }); writeFileSync(fileFor(c), JSON.stringify({ entries: st.entries })); }
    catch { /* disk busy */ }
  }, 400);
}

export function kbCollections() {
  const set = new Set([DEFAULT]);
  try { for (const f of readdirSync(dir())) { const m = f.match(/^kb-(.+)\.json$/); if (m) set.add(m[1]); } } catch { /* no directory */ }
  return [...set];
}

export function kbAll(collection) { return col(collection).entries; }

export function kbVisible(projectId, collection) {
  return col(collection).entries.filter((e) => e.scope === 'global' || (projectId && e.projectId === projectId));
}

export function kbGet(id, collection) {
  if (collection) return col(collection).entries.find((e) => e.id === id) || null;
  for (const c of kbCollections()) { const e = col(c).entries.find((x) => x.id === id); if (e) return e; }
  return null;
}

export function kbSave(entry) {
  const c = entry.collection || DEFAULT;
  const list = col(c).entries;
  const now = new Date().toISOString();
  if (entry.id) {
    const ex = list.find((e) => e.id === entry.id);
    if (ex) {
      Object.assign(ex, {
        title: entry.title ?? ex.title,
        body: entry.body ?? ex.body,
        tags: normTags(entry.tags) ?? ex.tags,
        type: entry.type ?? ex.type,
        source: entry.source ?? ex.source,
        scope: entry.scope ?? ex.scope,
        projectId: entry.scope === 'global' ? null : (entry.projectId ?? ex.projectId),
        updatedAt: now,
        chunks: null, embModel: null, // invalidate embeddings
      });
      persist(c);
      return summary(ex);
    }
  }
  const e = {
    id: `kb_${randomUUID().slice(0, 8)}`,
    collection: c,
    scope: entry.scope === 'global' ? 'global' : 'project',
    projectId: entry.scope === 'global' ? null : (entry.projectId || null),
    title: entry.title || 'Untitled',
    tags: normTags(entry.tags) || [],
    type: entry.type || 'note',
    body: entry.body || '',
    source: entry.source || '',
    createdAt: now,
    updatedAt: now,
    chunks: null,
    embModel: null,
  };
  list.push(e);
  persist(c);
  return summary(e);
}

export function kbPatch(patch) {
  const id = patch?.id;
  if (!id) return null;
  const current = kbGet(id, patch.collection);
  if (!current) return null;
  const c = current.collection || patch.collection || DEFAULT;
  const list = col(c).entries;
  const ex = list.find((e) => e.id === id);
  if (!ex) return null;

  const mode = patch.mode || 'append';
  const text = String(patch.body ?? patch.text ?? '');
  if (text) {
    if (mode === 'replace') ex.body = text;
    else if (mode === 'prepend') ex.body = ex.body ? `${text}\n\n${ex.body}` : text;
    else ex.body = ex.body ? `${ex.body}\n\n${text}` : text;
  }

  if (patch.title != null) ex.title = patch.title || ex.title;
  if (patch.type != null) ex.type = patch.type || ex.type;
  if (patch.source != null) ex.source = patch.source || ex.source;
  if (patch.scope != null) {
    ex.scope = patch.scope === 'global' ? 'global' : 'project';
    ex.projectId = ex.scope === 'global' ? null : (patch.projectId ?? ex.projectId);
  }
  const add = normTags(patch.tagsAdd) || [];
  const remove = new Set(normTags(patch.tagsRemove) || []);
  if (add.length || remove.size) {
    ex.tags = [...new Set([...(ex.tags || []), ...add])].filter((t) => !remove.has(t));
  }

  ex.updatedAt = new Date().toISOString();
  ex.chunks = null;
  ex.embModel = null;
  persist(c);
  return summary(ex);
}
function normTags(t) {
  if (t == null) return null;
  if (Array.isArray(t)) return t;
  return String(t).split(',').map((s) => s.trim()).filter(Boolean);
}
function summary(e) { return { id: e.id, title: e.title, scope: e.scope, type: e.type, tags: e.tags, collection: e.collection }; }

// Bulk insert: one disk write for the whole batch (for thousands of examples).
// Idempotent by title within a collection: on a match — update.
export function kbBulkSave(items, { collection, scope, projectId } = {}) {
  const c = collection || DEFAULT;
  const st = col(c);
  const list = st.entries;
  const now = new Date().toISOString();
  const byTitle = new Map(list.map((e) => [e.title, e]));
  let created = 0; let updated = 0;
  const ids = [];
  for (const it of (items || [])) {
    if (!it || !it.title) continue;
    const ex = byTitle.get(it.title);
    if (ex) {
      Object.assign(ex, {
        body: it.body ?? ex.body, tags: normTags(it.tags) ?? ex.tags, type: it.type ?? ex.type,
        source: it.source ?? ex.source, updatedAt: now, chunks: null, embModel: null,
      });
      ids.push(ex.id); updated++;
    } else {
      const e = {
        id: `kb_${randomUUID().slice(0, 8)}`, collection: c,
        scope: scope === 'global' ? 'global' : 'project',
        projectId: scope === 'global' ? null : (projectId || null),
        title: it.title, tags: normTags(it.tags) || [], type: it.type || 'note',
        body: it.body || '', source: it.source || '', createdAt: now, updatedAt: now, chunks: null, embModel: null,
      };
      list.push(e); byTitle.set(e.title, e); ids.push(e.id); created++;
    }
  }
  persist(c);
  return { created, updated, total: list.length, ids };
}

// Warm-up: compute embeddings for all entries of the collection (in batches, once).
export async function kbWarm(projectId, collection) {
  const pool = kbVisible(projectId, collection);
  if (!embeddingsAvailable()) return { ok: false, reason: 'embedder unavailable', total: pool.length, warmed: 0 };
  const ok = await ensureEmbeddings(pool, collection).catch(() => false);
  const warmed = pool.filter((e) => e.chunks && e.chunks.length).length;
  return { ok: !!ok, total: pool.length, warmed };
}

export function kbRemove(id, collection) {
  const c = collection || DEFAULT;
  const st = col(c);
  st.entries = st.entries.filter((e) => e.id !== id);
  persist(c);
  return { ok: true };
}

export function kbStats(projectId, collection) {
  const vis = kbVisible(projectId, collection);
  const byType = {}; const tagCount = {};
  for (const e of vis) {
    byType[e.type || 'note'] = (byType[e.type || 'note'] || 0) + 1;
    for (const t of (e.tags || [])) tagCount[t] = (tagCount[t] || 0) + 1;
  }
  return {
    collection: collection || DEFAULT,
    total: vis.length,
    project: vis.filter((e) => e.scope === 'project').length,
    global: vis.filter((e) => e.scope === 'global').length,
    byType,
    topTags: Object.entries(tagCount).sort((a, b) => b[1] - a[1]).slice(0, 20).map(([t, n]) => `${t}(${n})`),
    recent: vis.slice().sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''))
      .slice(0, 15).map((e) => `[${e.id}] ${e.title} (${e.scope}${e.type ? ', ' + e.type : ''})`),
    collections: kbCollections(),
  };
}

export function kbAnonymize({ projectId, collection, mode = 'team', includeGlobal = false, apply = false, limit = 40 } = {}) {
  const cols = collection ? [collection] : kbCollections();
  const anonymizer = createKbAnonymizer(mode);
  const patches = [];
  const changedCollections = new Set();
  let scanned = 0;
  let changed = 0;
  const now = new Date().toISOString();

  for (const c of cols) {
    const st = col(c);
    for (const e of st.entries) {
      const visible = e.scope === 'global' ? includeGlobal : (projectId && e.projectId === projectId);
      if (!visible) continue;
      scanned++;
      const next = anonymizedEntryFields(e, anonymizer, mode);
      const fields = [];
      for (const key of ['title', 'body', 'source']) if ((e[key] || '') !== (next[key] || '')) fields.push(key);
      if (JSON.stringify(e.tags || []) !== JSON.stringify(next.tags || [])) fields.push('tags');
      if (!fields.length) continue;

      changed++;
      if (patches.length < limit) {
        patches.push({
          id: e.id,
          collection: c,
          titleBefore: e.title,
          titleAfter: next.title,
          fields,
        });
      }

      if (apply) {
        e.title = next.title;
        e.body = next.body;
        e.source = next.source;
        e.tags = next.tags;
        e.updatedAt = now;
        e.chunks = null;
        e.embModel = null;
        changedCollections.add(c);
      }
    }
  }

  if (apply) for (const c of changedCollections) persist(c);
  return {
    ok: true,
    apply: !!apply,
    mode,
    collection: collection || null,
    includeGlobal: !!includeGlobal,
    scanned,
    changed,
    preview: patches,
    previewLimit: limit,
    replacements: anonymizer.stats(),
  };
}

function anonymizedEntryFields(e, anonymizer, mode) {
  return {
    title: anonymizer.text(e.title || ''),
    body: anonymizer.text(e.body || ''),
    source: anonymizer.text(e.source || ''),
    tags: (e.tags || []).map((t) => anonymizer.tag(t)).filter(Boolean),
  };
}

// Optional local lists that must not live in the repo: <userData>/kb-anonymize.json
// { "people": ["login"], "publicReplacements": [["\\bAcme\\b", "gi", "Project"]] }
function loadAnonymizeConfig() {
  try {
    const raw = JSON.parse(readFileSync(join(dir(), 'kb-anonymize.json'), 'utf8'));
    const people = Array.isArray(raw?.people) ? raw.people.map((p) => String(p).toLowerCase()).filter(Boolean) : [];
    const publicReplacements = (Array.isArray(raw?.publicReplacements) ? raw.publicReplacements : [])
      .filter((r) => Array.isArray(r) && r.length === 3)
      .map(([pattern, flags, replacement]) => [new RegExp(pattern, flags), String(replacement)]);
    return { people, publicReplacements };
  } catch {
    return { people: [], publicReplacements: [] };
  }
}

function createKbAnonymizer(mode = 'team', config = loadAnonymizeConfig()) {
  const maps = {
    people: new Map(),
    tickets: new Map(),
    mrs: new Map(),
    urls: new Map(),
    emails: new Map(),
    uuids: new Map(),
  };
  const reviewers = new Set(config.people);
  const { publicReplacements } = config;

  const map = (which, raw, prefix) => {
    const key = String(raw || '').toLowerCase();
    if (!key) return '';
    const m = maps[which];
    if (!m.has(key)) m.set(key, `${prefix}-${String(m.size + 1).padStart(3, '0')}`);
    return m.get(key);
  };

  const text = (value) => {
    let s = String(value || '');
    s = s.replace(/https?:\/\/[^\s)\]>"]+/gi, (m) => map('urls', m, 'url'));
    s = s.replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, (m) => `${map('emails', m, 'user')}@example.invalid`);
    s = s.replace(/\/home\/[^\s)\]'",`]+/g, '/workspace/project');
    s = s.replace(/\b[A-Z]{2,10}-\d+\b/g, (m) => map('tickets', m, 'TICKET'));
    s = s.replace(/!\d+\b/g, (m) => map('mrs', m, 'MR'));
    s = s.replace(/\bMR\s*#?\d+\b/gi, (m) => map('mrs', m.replace(/\s+/g, ''), 'MR'));
    s = s.replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, (m) => map('uuids', m, 'uuid'));
    s = s.replace(/@([a-z][a-z0-9_-]{2,})/gi, (_m, name) => `@${map('people', name, 'reviewer')}`);
    for (const name of reviewers) {
      const rx = new RegExp(`\\b${escapeRe(name)}\\b`, 'gi');
      s = s.replace(rx, map('people', name, 'reviewer'));
    }
    if (mode === 'public') for (const [rx, replacement] of publicReplacements) s = s.replace(rx, replacement);
    return s;
  };

  const tag = (value) => {
    const raw = String(value || '').trim();
    if (!raw) return '';
    const lowered = raw.replace(/^@/, '').toLowerCase();
    if (reviewers.has(lowered)) return map('people', lowered, 'reviewer').toLowerCase();
    const out = text(raw).toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
    return out || 'redacted';
  };

  return {
    text,
    tag,
    stats: () => Object.fromEntries(Object.entries(maps).map(([k, v]) => [k, v.size])),
  };
}

function escapeRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// --- Hybrid search ---
function keywordScores(q, pool) {
  const terms = String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
  const map = new Map();
  if (!terms.length) return map;
  for (const e of pool) {
    const title = (e.title || '').toLowerCase();
    const tags = (e.tags || []).join(' ').toLowerCase();
    const body = (e.body || '').toLowerCase();
    let score = 0;
    for (const t of terms) {
      if (title.includes(t)) score += 5;
      if (tags.includes(t)) score += 3;
      if (body.includes(t)) score += 1 + Math.min(2, (body.split(t).length - 1) * 0.2);
    }
    if (score > 0) map.set(e.id, score);
  }
  return map;
}

// Chunk an entry: title+tags as context + body windows by paragraphs (~700 chars)
function chunkTexts(e) {
  const ctx = `${e.title || ''} ${(e.tags || []).join(' ')}`.trim();
  const body = (e.body || '').trim();
  const chunks = [];
  let cur = '';
  for (const p of body.split(/\n\s*\n/)) {
    if (cur && (cur.length + p.length) > 700) { chunks.push(cur); cur = p; }
    else cur = cur ? `${cur}\n\n${p}` : p;
  }
  if (cur) chunks.push(cur);
  if (!chunks.length) chunks.push('');
  // bge: passages without a prefix (the instruction is needed only for the query)
  return chunks.slice(0, 40).map((ch) => `${ctx}\n${ch}`.slice(0, 1400));
}

// Compute embeddings of chunks for entries (in batches), store in memory+disk
async function ensureEmbeddings(pool, collection) {
  const need = pool.filter((e) => !e.chunks || e.embModel !== EMB_MODEL);
  if (need.length) {
    // flat list of chunks with a back-reference to entries
    const flat = [];
    for (const e of need) for (const t of chunkTexts(e)) flat.push({ e, t });
    const BATCH = 48;
    for (let i = 0; i < flat.length; i += BATCH) {
      const slice = flat.slice(i, i + BATCH);
      const vecs = await embed(slice.map((x) => x.t));
      if (!vecs) return false; // embedder unavailable
      slice.forEach((x, k) => { (x.e._tmp ||= []).push({ text: x.t, vec: vecs[k] }); });
    }
    for (const e of need) { if (e._tmp) { e.chunks = e._tmp; e.embModel = EMB_MODEL; delete e._tmp; } }
    persist(collection || DEFAULT);
  }
  return true;
}

async function semanticScores(q, pool, collection) {
  const ok = await ensureEmbeddings(pool, collection);
  if (!ok) return null;
  const qv = await embed([`${BGE_QUERY_PREFIX}${q}`]);
  if (!qv || !qv[0]) return null;
  const qvec = qv[0];
  const m = new Map();
  for (const e of pool) {
    if (!e.chunks || !e.chunks.length) continue;
    let best = 0;
    for (const ch of e.chunks) { const s = cosine(qvec, ch.vec); if (s > best) best = s; }
    m.set(e.id, best);
  }
  return m;
}

export async function kbSearch(query, { projectId, collection, limit = 8 } = {}) {
  const q = String(query || '').trim();
  const pool = kbVisible(projectId, collection);
  if (!pool.length) return [];
  if (!q) {
    return pool.slice().sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || '')).slice(0, limit).map((e) => toHit(e));
  }
  const kw = keywordScores(q, pool);
  let kwMax = 0; for (const v of kw.values()) kwMax = Math.max(kwMax, v);
  let sem = null;
  if (embeddingsAvailable()) { try { sem = await semanticScores(q, pool, collection); } catch { sem = null; } }
  const scored = [];
  for (const e of pool) {
    const kwN = kwMax > 0 ? (kw.get(e.id) || 0) / kwMax : 0;
    const semN = sem ? (sem.get(e.id) || 0) : 0;
    // focus on semantic accuracy, keyword as a supplement
    const score = sem ? (0.62 * semN + 0.38 * kwN) : kwN;
    if (score > 0.02) scored.push({ e, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map(({ e }) => toHit(e, q));
}

// Collection graph: nodes = entries, edges = semantic similarity (or shared tags)
export async function kbGraph(projectId, collection, { maxNodes = 400, neighbors = 4, threshold = 0.72 } = {}) {
  const pool = kbVisible(projectId, collection).slice(0, maxNodes);
  const nodes = pool.map((e) => ({ id: e.id, label: e.title, type: e.type || 'note', scope: e.scope, tags: e.tags || [] }));
  let edges = [];
  const ok = embeddingsAvailable() ? await ensureEmbeddings(pool, collection).catch(() => false) : false;
  if (ok) {
    // entry vector = normalized mean over chunks
    const vecs = new Map();
    for (const e of pool) {
      if (!e.chunks || !e.chunks.length) continue;
      const dim = e.chunks[0].vec.length;
      const acc = new Array(dim).fill(0);
      for (const ch of e.chunks) for (let i = 0; i < dim; i++) acc[i] += ch.vec[i];
      let n = 0; for (let i = 0; i < dim; i++) n += acc[i] * acc[i]; n = Math.sqrt(n) || 1;
      for (let i = 0; i < dim; i++) acc[i] /= n;
      vecs.set(e.id, acc);
    }
    const ids = [...vecs.keys()];
    for (const a of ids) {
      const va = vecs.get(a);
      const sims = [];
      for (const b of ids) { if (a === b) continue; const s = cosine(va, vecs.get(b)); if (s >= threshold) sims.push([b, s]); }
      sims.sort((x, y) => y[1] - x[1]);
      for (const [b, s] of sims.slice(0, neighbors)) edges.push({ source: a, target: b, weight: +s.toFixed(3) });
    }
  } else {
    // fallback: link entries with shared tags
    for (let i = 0; i < pool.length; i++) {
      for (let j = i + 1; j < pool.length; j++) {
        const shared = (pool[i].tags || []).filter((t) => (pool[j].tags || []).includes(t));
        if (shared.length) edges.push({ source: pool[i].id, target: pool[j].id, weight: shared.length });
      }
    }
  }
  // dedupe undirected edges
  const seen = new Set(); const out = [];
  for (const e of edges) { const k = [e.source, e.target].sort().join('|'); if (!seen.has(k)) { seen.add(k); out.push(e); } }
  return { nodes, edges: out, semantic: ok };
}

// Clustering a collection by semantic similarity — for a clear view
function entryVec(e) {
  if (!e.chunks || !e.chunks.length) return null;
  const dim = e.chunks[0].vec.length;
  const acc = new Array(dim).fill(0);
  for (const ch of e.chunks) for (let i = 0; i < dim; i++) acc[i] += ch.vec[i];
  let n = 0; for (let i = 0; i < dim; i++) n += acc[i] * acc[i]; n = Math.sqrt(n) || 1;
  for (let i = 0; i < dim; i++) acc[i] /= n;
  return acc;
}
function clusterLabel(items) {
  const tagCount = {};
  for (const e of items) for (const t of (e.tags || [])) tagCount[t] = (tagCount[t] || 0) + 1;
  const top = Object.entries(tagCount).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([t]) => t);
  if (top.length) return top.join(' · ');
  const typeCount = {};
  for (const e of items) typeCount[e.type || 'note'] = (typeCount[e.type || 'note'] || 0) + 1;
  const tp = Object.entries(typeCount).sort((a, b) => b[1] - a[1])[0];
  return tp ? tp[0] : (items[0]?.title || 'group');
}
export async function kbClusters(projectId, collection, { threshold = 0.78 } = {}) {
  const pool = kbVisible(projectId, collection);
  const ok = embeddingsAvailable() ? await ensureEmbeddings(pool, collection).catch(() => false) : false;
  const clusters = []; // { items:[], sum:[], count, centroid }
  if (ok) {
    for (const e of pool) {
      const v = entryVec(e);
      if (!v) { clusters.push({ items: [e], sum: null, count: 1, centroid: null }); continue; }
      let best = null; let bestS = threshold;
      for (const c of clusters) { if (!c.centroid) continue; const s = cosine(v, c.centroid); if (s >= bestS) { bestS = s; best = c; } }
      if (best) {
        best.items.push(e);
        for (let i = 0; i < v.length; i++) best.sum[i] += v[i];
        best.count++;
        const nrm = Math.sqrt(best.sum.reduce((a, x) => a + x * x, 0)) || 1;
        best.centroid = best.sum.map((x) => x / nrm);
      } else {
        clusters.push({ items: [e], sum: v.slice(), count: 1, centroid: v.slice() });
      }
    }
  } else {
    const byType = {};
    for (const e of pool) (byType[e.type || 'note'] ||= []).push(e);
    for (const arr of Object.values(byType)) clusters.push({ items: arr });
  }
  const out = clusters.map((c) => ({
    label: clusterLabel(c.items),
    size: c.items.length,
    entries: c.items.map((e) => ({ id: e.id, title: e.title, type: e.type, tags: e.tags, scope: e.scope, snippet: snippet(e.body, '') })),
  })).sort((a, b) => b.size - a.size);
  return { clusters: out, semantic: ok, total: pool.length };
}

function toHit(e, q) {
  return { id: e.id, title: e.title, tags: e.tags, type: e.type, scope: e.scope, collection: e.collection, snippet: snippet(e.body, q), updatedAt: e.updatedAt };
}
function snippet(body, q) {
  const text = (body || '').replace(/\s+/g, ' ').trim();
  if (!q) return text.slice(0, 220);
  const i = text.toLowerCase().indexOf(String(q).toLowerCase().split(/\s+/)[0]);
  if (i < 0) return text.slice(0, 220);
  const start = Math.max(0, i - 60);
  return (start > 0 ? '…' : '') + text.slice(start, start + 220) + (text.length > start + 220 ? '…' : '');
}
