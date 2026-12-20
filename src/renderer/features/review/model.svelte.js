// Review mode store + actions. Data comes live from the forge backend (GitHub/GitLab) — no mock
// data. When there is no token / no PR the store is empty and the UI shows an empty state
// (and on no-auth the connect modal is forced).
import deck from '../../shared/ipc/deck.js';
import { state, activeProject } from '../../entities/session/session.js';
import { isPathExcluded } from '../../entities/project/project.js';
import { promptText, alertModal, confirmModal } from '../../shared/ui/prompt.svelte.js';
import { openPrDialog } from './pr-dialog.svelte.js';

const EMPTY_META = { title: '', branch: '', base: 'main', files: 0, commits: 0, add: 0, del: 0 };
const BRIEFING_LANGUAGE_KEY = 'deck.briefing.language';
const BRIEFING_VARIANT_KEY = 'deck.briefing.variant';
const briefingLanguages = new Set(['en', 'ru', 'uk']);
const briefingVariants = new Set(['technical', 'user-journey']);

function storedBriefingLanguage() {
  try {
    const value = localStorage.getItem(BRIEFING_LANGUAGE_KEY);
    return briefingLanguages.has(value) ? value : 'en';
  } catch { return 'en'; }
}

function storedBriefingVariant() {
  try {
    const value = localStorage.getItem(BRIEFING_VARIANT_KEY);
    return briefingVariants.has(value) ? value : 'technical';
  } catch { return 'technical'; }
}

export const reviewStore = $state({
  meta: EMPTY_META,
  files: [],
  diffs: {},
  threads: [],
  file: '',
  sel: null,
  filter: 'open',        // 'open' | 'resolved' | 'all'
  base: 'main',
  layout: 'threads',     // 'threads' | 'diff' | 'summary'
  detail: false,         // summary → drilled into a thread's diff
  composerCtxByProject: {}, // { [projectId]: [{ id, label, file, line, body }] } — threads queued as agent context, per project
  viewed: {},            // { [fileId]: true } — files the user marked as reviewed
  collapsed: {},         // { [folderPath]: true } — collapsed folders in the panel
  expanded: {},          // { [fileId]: { [hunkNo]: { above, below } } } — extra local context rows
  fileText: {},          // { [fileId]: { lines } } — local file contents used for context expansion
  status: 'idle',        // 'idle' | 'loading' | 'ok' | 'no-auth' | 'no-pr' | 'unsupported' | 'error'
  host: null,            // git host of the current project (github.com / gitlab.com)
  error: '',
  dir: null,             // project dir the current review was loaded for
  prs: [],               // all open PRs/MRs of the repo (the picker) — [{ ref, num, title, branch, base, state, url, draft, author, mine }]
  branches: [],          // remote branch names (base/source candidates), loaded on demand
  current: '',           // current local branch (the default head when creating a PR)
  multi: false,          // true when reviewing a microservices parent (per-repo pickers)
  repos: [],             // per-repo info in multi mode — [{ label, dir, host, status, prs, pr, num, title, branch, base, url }]
  repoSel: {},           // multi mode: { [repoLabel]: ref } — each service's chosen PR/MR
  refreshing: false,     // a background/manual refresh is in flight (cached data shown meanwhile)
  semanticOpen: true,
  semanticLoading: false,
  semanticError: '',
  semanticReview: null,
  semanticEngine: '',
  semanticKnowledgeSources: [],
  semanticStale: false,
  semanticStaleReasons: [],
  semanticSourceKey: '',
  semanticStartedAt: 0,
  semanticFileCount: 0,
  briefing: null,
  briefingLanguage: storedBriefingLanguage(),
  briefingVariant: storedBriefingVariant(),
  briefingTarget: null,
  briefingLoading: false,
  briefingNarrating: false,
  briefingStartedAt: 0,
  briefingError: '',
  briefingEmpty: '',
  briefingSourceKey: '',
  debug: false,           // review hit-test debugger overlay
  debugHit: null,         // last pointer target snapshot while debug is enabled
});

// Default and explicitly selected reviews are distinct entries. Selecting another MR must not
// replace the branch-matched review restored the next time this worktree opens.
const reviewCache = new Map(); // `${dir}\n${selection}` -> review payload
const refreshTimers = new Map();
const inflight = new Map();
const activeReviewSelections = new Map(); // dir -> loadKey(dir, selected PR/MR)
const semanticRuns = new Map(); // project + review fingerprint -> { startedAt, promise, result, error }
let semanticRequest = 0;
let briefingRequest = 0;

function clearBriefing() {
  briefingRequest += 1;
  reviewStore.briefing = null;
  reviewStore.briefingTarget = null;
  reviewStore.briefingLoading = false;
  reviewStore.briefingNarrating = false;
  reviewStore.briefingStartedAt = 0;
  reviewStore.briefingError = '';
  reviewStore.briefingEmpty = '';
  reviewStore.briefingSourceKey = '';
}

function clearSemanticReview() {
  semanticRequest += 1;
  reviewStore.semanticLoading = false; reviewStore.semanticError = ''; reviewStore.semanticReview = null; reviewStore.semanticEngine = ''; reviewStore.semanticKnowledgeSources = [];
  reviewStore.semanticStale = false; reviewStore.semanticStaleReasons = [];
  reviewStore.semanticSourceKey = ''; reviewStore.semanticStartedAt = 0; reviewStore.semanticFileCount = 0;
}

function setEmpty(status) {
  reviewStore.meta = EMPTY_META; reviewStore.files = []; reviewStore.diffs = {}; reviewStore.threads = [];
  reviewStore.file = ''; reviewStore.sel = null; reviewStore.viewed = {}; reviewStore.collapsed = {}; reviewStore.expanded = {}; reviewStore.fileText = {};
  reviewStore.prs = []; reviewStore.repos = []; reviewStore.multi = false;
  clearSemanticReview();
  clearBriefing();
  reviewStore.status = status;
}

function applyOk(r, dir = reviewStore.dir) {
  reviewStore.meta = r.meta; reviewStore.files = r.files; reviewStore.diffs = r.diffs; reviewStore.threads = r.threads;
  reviewStore.prs = r.prs || []; reviewStore.multi = !!r.multi; reviewStore.repos = r.repos || [];
  reviewStore.expanded = {}; reviewStore.fileText = {};
  reviewStore.base = r.meta?.base || 'main'; reviewStore.host = r.meta?.pr?.host || r.host || reviewStore.host;
  if (!reviewStore.files.some((f) => f.id === reviewStore.file)) { reviewStore.file = r.files[0]?.id ?? ''; reviewStore.sel = null; }
  reviewStore.status = 'ok'; reviewStore.error = '';
  void loadSemanticReview({ review: r, dir });
  void loadBriefing({ review: r, dir });
}

function cacheSnapshot(r) {
  return {
    meta: r.meta, files: r.files, diffs: r.diffs, threads: r.threads, prs: r.prs || [],
    multi: !!r.multi, repos: r.repos || [], host: r.host, cachedAt: Date.now(),
  };
}

function loadKey(dir, sel) { return `${dir || ''}\n${JSON.stringify(sel || null)}`; }

function sameReviewRef(a, b) {
  if (!a || !b) return false;
  if (a.number != null || b.number != null) return a.number != null && a.number === b.number;
  if (a.iid != null || b.iid != null) return a.iid != null && a.iid === b.iid;
  return false;
}

function selectionIsCurrent(sel) {
  if (sel == null) return true;
  if (reviewStore.multi && sel && typeof sel === 'object' && sel.number == null && sel.iid == null) {
    return Object.entries(sel).every(([label, ref]) => {
      const repo = reviewStore.repos.find((item) => item.label === label);
      return sameReviewRef(ref, repo?.pr);
    });
  }
  return sameReviewRef(sel, reviewStore.meta?.pr);
}

function scheduleBackgroundRefresh(dir, sel) {
  if (!dir) return;
  const key = loadKey(dir, sel);
  if (refreshTimers.has(key) || inflight.has(key)) return;
  refreshTimers.set(key, setTimeout(() => {
    refreshTimers.delete(key);
    if (reviewStore.dir !== dir || activeReviewSelections.get(dir) !== key) return;
    loadReview(dir, sel, { force: true }).catch(() => {});
  }, 250));
}

// Load the review for a project dir. sel — single repo: a PR/MR ref ({number}/{iid}); multi repo:
// a { [repoLabel]: ref } map. Paints cached data for the dir instantly (or empties — never another
// project's data), then background-fetches and reconciles. force=true keeps current data while it
// refreshes (manual refresh button). A late response for a dir the user already left is dropped.
export async function loadReview(dir, sel = null, { force = false } = {}) {
  const prevDir = reviewStore.dir;
  const selectionKey = loadKey(dir, sel);
  const activeSelectionKey = activeReviewSelections.get(dir);
  reviewStore.dir = dir || null;
  if (sel == null) reviewStore.repoSel = {}; // fresh entry / project switch → drop per-repo picks
  // Project switch → drop per-project view state so it never carries over (even on cache paint).
  if (dir !== prevDir) {
    reviewStore.viewed = {}; reviewStore.collapsed = {}; reviewStore.file = ''; reviewStore.sel = null;
    clearSemanticReview();
  }
  if (!dir) { setEmpty('idle'); reviewStore.refreshing = false; return; }
  if (state.activeId && activeProject()?.dir === dir) {
    deck.markProjectReviewSeen?.(state.activeId).catch(() => {});
  }
  console.log('[review] loadReview', dir, sel ? `sel=${JSON.stringify(sel)}` : '', force ? '(force)' : '');

  // Repeated project effects use sel=null. While this same worktree has a manual MR selected or
  // loading, that default request is observational only and must not replace the explicit choice.
  if (!force && dir === prevDir && sel == null && activeSelectionKey && activeSelectionKey !== selectionKey) return;
  if (!force && dir === prevDir && reviewStore.status === 'ok' && reviewStore.files.length && selectionIsCurrent(sel)) {
    scheduleBackgroundRefresh(dir, currentSel());
    return;
  }
  activeReviewSelections.set(dir, selectionKey);

  let cached = !force ? reviewCache.get(selectionKey) : null;
  if (!cached && !force) {
    try {
      const disk = await deck.forgeReviewCache(dir, sel);
      if (reviewStore.dir !== dir || activeReviewSelections.get(dir) !== selectionKey) return;
      if (disk?.status === 'ok') {
        cached = disk;
        reviewCache.set(selectionKey, cacheSnapshot(disk));
      }
    } catch { /* cache miss / old preload */ }
  }
  if (force) { reviewStore.refreshing = true; }                 // keep current data, just refresh
  else if (cached) {
    applyOk(cached, dir);
    reviewStore.refreshing = false;
    scheduleBackgroundRefresh(dir, currentSel());
    return;
  } // instant correct-project paint
  else if (dir === prevDir && sel != null && reviewStore.status === 'ok' && reviewStore.files.length) {
    reviewStore.refreshing = true;
  } else { setEmpty('loading'); reviewStore.refreshing = false; }

  const reqDir = dir;
  const reqKey = loadKey(dir, sel);
  if (inflight.has(reqKey)) return inflight.get(reqKey);
  const run = (async () => {
  let r;
  try { r = await deck.forgeReviews(dir, sel); }
  catch (e) {
    if (reviewStore.dir !== reqDir || activeReviewSelections.get(reqDir) !== reqKey) return;
    console.error('[review] load failed', e); setEmpty('error'); reviewStore.error = String(e?.message || e); reviewStore.refreshing = false; return;
  }
  if (reviewStore.dir !== reqDir || activeReviewSelections.get(reqDir) !== reqKey) return;
  reviewStore.refreshing = false;
  console.log('[review] status:', r?.status, r?.status === 'ok' ? `(${r.files.length} files, ${r.threads.length} threads, ${r.prs?.length || 0} PRs${r.multi ? ', ' + r.repos.length + ' repos' : ''})` : (r?.error || r?.host || ''));
  if (r?.status === 'ok') { applyOk(r, reqDir); reviewCache.set(reqKey, cacheSnapshot(r)); }
  else {
    reviewCache.delete(reqKey); setEmpty(r?.status || 'error');
    reviewStore.host = r?.host || reviewStore.host; reviewStore.error = r?.error || '';
    reviewStore.prs = r?.prs || []; reviewStore.repos = r?.repos || []; reviewStore.multi = !!r?.multi;
    if (reviewStore.status === 'no-auth') connectGit(dir);
  }
  })();
  inflight.set(reqKey, run);
  try { return await run; }
  finally { inflight.delete(reqKey); }
}

// Sel to re-pass when reloading in place (refresh / after an action) so we stay on the same PR(s).
function currentSel() { return reviewStore.multi ? { ...reviewStore.repoSel } : (reviewStore.meta?.pr || null); }

// Manual refresh button — force a fetch while keeping the current view.
export function refreshReview() { if (reviewStore.dir) loadReview(reviewStore.dir, currentSel(), { force: true }); }

// Switch the panel to another open PR/MR (single-repo picker).
export function selectPr(ref) { if (ref) loadReview(reviewStore.dir, ref); }

// Switch one service's PR/MR in a multi-repo review (keeps the other services' picks).
export function selectRepoPr(label, ref) {
  if (!ref) return;
  reviewStore.repoSel = { ...reviewStore.repoSel, [label]: ref };
  loadReview(reviewStore.dir, { ...reviewStore.repoSel });
}

// My open PRs/MRs only (the picker shows what I authored). Falls back to all if author is unknown.
export const minePrs = (list) => (list || []).filter((p) => p.mine);

// —— exclude filtering ——
// Review file ids are paths relative to the project dir (the repo for a single repo, or
// "<repo>/<path>" under a microservice parent) — exactly what the tree's "Exclude" action stores
// in project.excludes. So the same rule that hides folders/files in the tree hides them here too.
// These read state reactively, so calling them in templates re-filters when excludes change.
function activeExcludes() { return activeProject()?.excludes || []; }
export function isReviewFileExcluded(id) { const ex = activeExcludes(); return ex.length ? isPathExcluded(id, ex) : false; }
export function visibleFiles() { const ex = activeExcludes(); return ex.length ? reviewStore.files.filter((f) => !isPathExcluded(f.id, ex)) : reviewStore.files; }
export function visibleThreads() { const ex = activeExcludes(); return ex.length ? reviewStore.threads.filter((t) => !isPathExcluded(t.file, ex)) : reviewStore.threads; }

export function toggleViewed(id) { reviewStore.viewed = { ...reviewStore.viewed, [id]: !reviewStore.viewed[id] }; }
export function toggleFolder(path) { reviewStore.collapsed = { ...reviewStore.collapsed, [path]: !reviewStore.collapsed[path] }; }
export function viewedCount() { return reviewStore.files.filter((f) => reviewStore.viewed[f.id]).length; }

// Group the flat file list into a folder tree and flatten it into ordered rows for the panel,
// honouring collapsed folders. Rows: { type:'folder', path, name, depth, open } | { type:'file', f, depth }.
export function flattenFiles(files, collapsed) {
  const root = { dirs: new Map(), files: [] };
  for (const f of files) {
    let node = root;
    for (const seg of (f.dir || '').split('/').filter(Boolean)) {
      if (!node.dirs.has(seg)) node.dirs.set(seg, { dirs: new Map(), files: [] });
      node = node.dirs.get(seg);
    }
    node.files.push(f);
  }
  const rows = [];
  const walk = (node, prefix, depth) => {
    for (const name of [...node.dirs.keys()].sort()) {
      const path = prefix ? prefix + '/' + name : name;
      const open = !collapsed[path];
      rows.push({ type: 'folder', path, name, depth, open });
      if (open) walk(node.dirs.get(name), path, depth + 1);
    }
    for (const f of node.files.slice().sort((a, b) => a.name.localeCompare(b.name))) {
      rows.push({ type: 'file', f, depth });
    }
  };
  walk(root, '', 0);
  return rows;
}

export function fileById(id) { return reviewStore.files.find((f) => f.id === id); }
export function matches(t, filter) {
  return filter === 'all' ? true : filter === 'open' ? t.status === 'open' : t.status !== 'open';
}

export function reply(id, text) {
  const t = reviewStore.threads.find((x) => x.id === id);
  if (!t) return;
  t.comments = [...t.comments, { who: 'you', init: 'Y', name: 'You', time: 'just now', text }]; // optimistic
  if (reviewStore.status === 'ok' && t.ref && reviewStore.dir) deck.forgeReply(reviewStore.dir, t.ref, text).catch(() => {});
}
export function toggleResolve(id) {
  const t = reviewStore.threads.find((x) => x.id === id);
  if (!t) return;
  const next = t.status === 'open' ? 'resolved' : 'open';
  t.status = next; // optimistic
  if (reviewStore.status === 'ok' && t.ref && reviewStore.dir) deck.forgeResolve(reviewStore.dir, t.ref, next === 'resolved').catch(() => {});
}
// The queued review context for a project (defaults to the active project).
export function ctxFor(pid = state.activeId) { return reviewStore.composerCtxByProject[pid] || []; }
function setCtx(pid, list) { reviewStore.composerCtxByProject = { ...reviewStore.composerCtxByProject, [pid]: list }; }

export function toComposer(th) {
  const pid = state.activeId; if (!pid) return;
  const cur = ctxFor(pid);
  if (cur.some((c) => c.id === th.id)) return;
  const f = fileById(th.file);
  setCtx(pid, [...cur, {
    id: th.id,
    label: `${f ? f.name : th.file}:${th.line} · ${th.comments[0].name}`,
    file: f ? `${f.dir}${f.name}` : th.file,
    line: th.line,
    body: th.comments.map((m) => `${m.name}: ${m.text}`).join('\n'), // snapshot so it survives a project switch
  }]);
}
export function toComposerAll() {
  reviewStore.threads.filter((t) => t.status === 'open' && !t.agent).forEach(toComposer);
}
export function removeCtx(id) {
  const pid = state.activeId; if (!pid) return;
  setCtx(pid, ctxFor(pid).filter((c) => c.id !== id));
}
export function newThread(fileId, line, side, text) {
  const id = `th-${fileId}-${line}-${reviewStore.threads.length}`;
  reviewStore.threads = [...reviewStore.threads,
    { id, file: fileId, line, side, status: 'open', agent: null,
      comments: [{ who: 'you', init: 'Y', name: 'You', time: 'just now', text }] }];
  reviewStore.sel = id;
}
export function selectThread(th) { reviewStore.file = th.file; reviewStore.sel = th.id; }
export function setFile(id) { reviewStore.file = id; reviewStore.sel = null; }
export function setFilter(f) { reviewStore.filter = f; }
export function setLayout(l) {
  reviewStore.layout = l; reviewStore.detail = false;
}
export function toggleReviewDebug() { reviewStore.debug = !reviewStore.debug; }

function semanticSource(review = reviewStore, checkoutDir = reviewStore.dir) {
  return {
    kind: 'forge-review',
    checkoutDir,
    meta: review.meta,
    files: review.files,
    diffs: review.diffs,
    repos: review.repos || [],
  };
}

function semanticSourceKey(source) {
  let hash = 2166136261;
  const add = (value) => {
    const text = String(value ?? '');
    for (let i = 0; i < text.length; i += 1) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
  };
  const pr = source.meta?.pr || {};
  [source.checkoutDir, pr.provider, pr.host, pr.number, pr.iid, source.meta?.branch, source.meta?.base].forEach(add);
  const paths = (source.files || []).map((file) => file.id).filter(Boolean).sort();
  for (const path of paths) {
    add(path);
    for (const row of source.diffs?.[path] || []) {
      add(row.t); add(row.n); add(row.at); add(row.ctx); add(row.c);
    }
  }
  return `${pr.provider || 'forge'}:${pr.number || pr.iid || source.meta?.num || 'review'}:${(hash >>> 0).toString(16)}`;
}

export async function loadBriefing({ review = null, dir = reviewStore.dir, generate = false, refresh = false, narrate = false } = {}) {
  const reviewDir = dir || reviewStore.dir;
  const project = state.projects.find((item) => item.dir === reviewDir);
  const payload = review || reviewStore;
  if (!project?.id || reviewStore.dir !== reviewDir) return;
  const hasReview = reviewStore.status === 'ok' && !!payload.files?.length;
  const source = hasReview ? semanticSource(payload, reviewDir) : null;
  const sourceKey = `${source ? semanticSourceKey(source) : `local:${project.id}`}:language:${reviewStore.briefingLanguage}:variant:${reviewStore.briefingVariant}`;
  const request = ++briefingRequest;
  if (!reviewStore.briefingLoading || reviewStore.briefingSourceKey !== sourceKey) reviewStore.briefingStartedAt = Date.now();
  if (reviewStore.briefingSourceKey !== sourceKey) {
    reviewStore.briefing = null;
    reviewStore.briefingTarget = null;
  }
  reviewStore.briefingSourceKey = sourceKey;
  reviewStore.briefingLoading = true;
  reviewStore.briefingNarrating = narrate;
  reviewStore.briefingError = '';
  reviewStore.briefingEmpty = '';
  try {
    const result = await deck.reviewBriefing(project.id, { source, generate, refresh, narrate, language: reviewStore.briefingLanguage, variant: reviewStore.briefingVariant });
    if (request !== briefingRequest || reviewStore.dir !== reviewDir || reviewStore.briefingSourceKey !== sourceKey) return;
    reviewStore.briefing = result?.phase === 'ready' ? result : null;
    reviewStore.briefingTarget = result?.target || null;
    reviewStore.briefingEmpty = result?.phase === 'empty' ? result.message || '' : '';
  } catch (error) {
    if (request === briefingRequest && reviewStore.dir === reviewDir) reviewStore.briefingError = String(error?.message || error);
  } finally {
    if (request === briefingRequest && reviewStore.dir === reviewDir) {
      reviewStore.briefingLoading = false;
      reviewStore.briefingNarrating = false;
    }
  }
}

export function generateBriefing(refresh = false) {
  return loadBriefing({ generate: true, refresh });
}

export function narrateBriefingVideo() {
  return loadBriefing({ narrate: true });
}

export function setBriefingLanguage(language) {
  if (!briefingLanguages.has(language) || reviewStore.briefingLanguage === language) return;
  reviewStore.briefingLanguage = language;
  try { localStorage.setItem(BRIEFING_LANGUAGE_KEY, language); } catch { /* preference remains in memory */ }
  return loadBriefing();
}

export function setBriefingVariant(variant) {
  if (!briefingVariants.has(variant) || reviewStore.briefingVariant === variant) return;
  reviewStore.briefingVariant = variant;
  try { localStorage.setItem(BRIEFING_VARIANT_KEY, variant); } catch { /* preference remains in memory */ }
  return loadBriefing();
}

export async function openBriefingVideo() {
  if (!reviewStore.briefing?.videoAvailable || !reviewStore.briefing.video) return;
  const video = reviewStore.briefing.video;
  try {
    const result = await deck.reviewOpenBriefingVideo(video);
    if (reviewStore.briefing?.video === video) reviewStore.briefingError = result?.error || '';
  } catch (error) {
    if (reviewStore.briefing?.video === video) reviewStore.briefingError = String(error?.message || error);
  }
}

export async function loadSemanticReview({ refresh = false, review = null, dir = reviewStore.dir } = {}) {
  const reviewDir = dir || reviewStore.dir;
  const project = state.projects.find((item) => item.dir === reviewDir);
  const payload = review || reviewStore;
  if (!project?.id || reviewStore.dir !== reviewDir || reviewStore.status !== 'ok' || !payload.files?.length) return;
  const source = semanticSource(payload, reviewDir);
  const sourceKey = semanticSourceKey(source);
  const runKey = `${project.id}:${reviewDir}:${sourceKey}`;
  let run = !refresh ? semanticRuns.get(runKey) : null;
  const completedAt = Number(run?.result?.generatedAt || 0);
  if (run && !run.promise && completedAt && Date.now() - completedAt > 5 * 60_000) {
    semanticRuns.delete(runKey);
    run = null;
  }
  const request = ++semanticRequest;
  if (reviewStore.semanticSourceKey !== sourceKey) {
    reviewStore.semanticReview = null;
    reviewStore.semanticEngine = '';
    reviewStore.semanticKnowledgeSources = [];
    reviewStore.semanticStale = false;
    reviewStore.semanticStaleReasons = [];
  }
  reviewStore.semanticSourceKey = sourceKey;
  if (!run) {
    const startedAt = Date.now();
    const entry = { startedAt, promise: null, result: null, error: null };
    entry.promise = deck.semanticDiff(project.id, { refresh, source })
      .then((result) => { entry.result = result; return result; })
      .catch((error) => { entry.error = error; throw error; })
      .finally(() => { entry.promise = null; });
    semanticRuns.set(runKey, entry);
    run = entry;
    while (semanticRuns.size > 24) semanticRuns.delete(semanticRuns.keys().next().value);
  }
  reviewStore.semanticStartedAt = run.startedAt;
  reviewStore.semanticFileCount = payload.files.length;
  reviewStore.semanticLoading = true;
  reviewStore.semanticError = '';
  try {
    if (run.error) throw run.error;
    const result = run.result || await run.promise;
    if (request !== semanticRequest || reviewStore.dir !== reviewDir || reviewStore.semanticSourceKey !== sourceKey) return;
    if (result?.phase === 'ready' && result.review) {
      reviewStore.semanticReview = result.review;
      reviewStore.semanticEngine = result.engine || '';
      reviewStore.semanticKnowledgeSources = result.knowledgeSources || [];
      reviewStore.semanticStale = !!result.stale;
      reviewStore.semanticStaleReasons = result.staleReasons || [];
    } else if (result?.phase === 'error') {
      reviewStore.semanticError = result.error || 'Semantic review failed';
      reviewStore.semanticStale = !!result.stale;
      reviewStore.semanticStaleReasons = result.staleReasons || [];
    } else {
      reviewStore.semanticReview = null;
      reviewStore.semanticEngine = '';
      reviewStore.semanticKnowledgeSources = [];
      reviewStore.semanticStale = false;
      reviewStore.semanticStaleReasons = [];
    }
  } catch (error) {
    if (request === semanticRequest && reviewStore.dir === reviewDir) reviewStore.semanticError = String(error?.message || error);
  } finally {
    if (request === semanticRequest && reviewStore.dir === reviewDir) reviewStore.semanticLoading = false;
  }
}

export function refreshSemanticReview() {
  return loadSemanticReview({ refresh: true });
}

function targetForReviewFile(fileId) {
  if (!fileId) return { dir: reviewStore.dir, rel: '' };
  if (reviewStore.multi) {
    const repo = (reviewStore.repos || [])
      .filter((r) => r.label && fileId.startsWith(r.label + '/'))
      .sort((a, b) => b.label.length - a.label.length)[0];
    if (repo) return { dir: repo.dir, rel: fileId.slice(repo.label.length + 1) };
  }
  return { dir: reviewStore.dir, rel: fileId };
}

async function ensureFileText(fileId) {
  if (reviewStore.fileText[fileId]) return reviewStore.fileText[fileId];
  const { dir, rel } = targetForReviewFile(fileId);
  if (!dir || !rel) return null;
  const res = await deck.readFile(`${dir}/${rel}`);
  const text = typeof res === 'string' ? res : res?.content;
  if (typeof text !== 'string') return null;
  const entry = { lines: text.replace(/\r\n/g, '\n').split('\n') };
  reviewStore.fileText = { ...reviewStore.fileText, [fileId]: entry };
  return entry;
}

export async function expandContext(fileId, hunkNo, direction, amount = 20) {
  await ensureFileText(fileId);
  const cur = reviewStore.expanded[fileId]?.[hunkNo] || { above: 0, below: 0 };
  const next = {
    above: direction === 'above' ? (amount === 'all' ? 1_000_000 : cur.above + amount) : cur.above,
    below: direction === 'below' ? (amount === 'all' ? 1_000_000 : cur.below + amount) : cur.below,
  };
  reviewStore.expanded = {
    ...reviewStore.expanded,
    [fileId]: { ...(reviewStore.expanded[fileId] || {}), [hunkNo]: next },
  };
}

function hunkRange(start, count) {
  return count === 1 ? String(start) : `${start},${count}`;
}

function linePatch(rel, d, fileLines = []) {
  const path = String(rel || '').replace(/\\/g, '/');
  const prev = d.n > 1 ? fileLines[d.n - 2] : null;
  if (d.t === 'add') {
    const next = fileLines[d.n] ?? null;
    const oldStart = prev != null ? d.n - 1 : (next != null ? d.n : Math.max(0, d.n - 1));
    const oldCount = (prev != null ? 1 : 0) + (next != null ? 1 : 0);
    const newStart = oldStart || d.n;
    const newCount = oldCount + 1;
    const body = [
      ...(prev != null ? [' ' + prev] : []),
      '+' + (d.c || ''),
      ...(next != null ? [' ' + next] : []),
    ];
    return `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -${hunkRange(oldStart, oldCount)} +${hunkRange(newStart, newCount)} @@\n${body.join('\n')}\n`;
  }
  if (d.t === 'del') {
    const next = fileLines[d.n - 1] ?? null;
    const start = prev != null ? d.n - 1 : d.n;
    const ctxCount = (prev != null ? 1 : 0) + (next != null ? 1 : 0);
    const newStart = ctxCount ? start : Math.max(0, start - 1);
    const body = [
      ...(prev != null ? [' ' + prev] : []),
      '-' + (d.c || ''),
      ...(next != null ? [' ' + next] : []),
    ];
    return `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -${hunkRange(start, ctxCount + 1)} +${hunkRange(newStart, ctxCount)} @@\n${body.join('\n')}\n`;
  }
  return '';
}

export async function revertReviewLine(fileId, d) {
  if (!d || (d.t !== 'add' && d.t !== 'del')) return;
  const { dir, rel } = targetForReviewFile(fileId);
  if (!dir || !rel) return;
  const file = await ensureFileText(fileId).catch(() => null);
  const res = await deck.gitRevertHunk(dir, linePatch(rel, d, file?.lines || []));
  if (res?.error) alertModal('Revert line failed:\n' + (res.out || res.error));
}

// —— pull-request management (create / edit / change base / close) ——
// All host calls happen in main (token never reaches here); on success we reload to reflect state.

// Load the repo's remote branches (base/source candidates) into the store, once per dir is enough.
export async function loadBranches(dir = reviewStore.dir) {
  if (!dir) return;
  try { const r = await deck.forgeBranches(dir); reviewStore.branches = r?.branches || []; reviewStore.current = r?.current || ''; }
  catch { /* keep whatever we had */ }
}

// Change the PR/MR target (base) branch. With no real PR it's just a local compare label.
export async function changeBase(base) {
  if (base === reviewStore.base) return;
  const pr = reviewStore.meta?.pr;
  reviewStore.base = base; // optimistic label
  if (!pr) return;
  const r = await deck.forgeUpdatePr(reviewStore.dir, pr, { base });
  if (r?.error) { alertModal('Change base failed:\n' + r.error); }
  await loadReview(reviewStore.dir, pr); // re-diff against the new base
}

// Open the create-PR dialog for a repo (defaults to the project; pass a child repo dir in multi).
export async function startCreatePr(dir = reviewStore.dir) {
  if (!dir) return;
  let info = null;
  try { info = await deck.forgeBranches(dir); } catch { /* offline → free input */ }
  const branches = info?.branches?.length ? info.branches : ['main'];
  const head = info?.current || branches[0];
  const base = branches.find((b) => b !== head) || branches[0];
  openPrDialog({ mode: 'create', title: head, head, base, branches, onSubmit: (vals) => submitCreatePr(dir, vals) });
}
async function submitCreatePr(dir, { title, body, base, head }) {
  const r = await deck.forgeCreatePr(dir, { title, body, base, head });
  if (r?.error) throw new Error(r.error);
  const ref = r.number ? { number: r.number } : r.iid ? { iid: r.iid } : null;
  if (reviewStore.multi) {
    const label = reviewStore.repos.find((e) => e.dir === dir)?.label;
    if (label && ref) reviewStore.repoSel = { ...reviewStore.repoSel, [label]: ref };
    await loadReview(reviewStore.dir, { ...reviewStore.repoSel });
  } else {
    await loadReview(reviewStore.dir, ref);
  }
}

// Open the edit dialog for the loaded PR (title + description).
export function startEditPr() {
  const m = reviewStore.meta; if (!m?.pr) return;
  openPrDialog({ mode: 'edit', title: m.rawTitle || '', body: m.body || '', onSubmit: submitEditPr });
}
async function submitEditPr({ title, body }) {
  const pr = reviewStore.meta?.pr; if (!pr) return;
  const r = await deck.forgeUpdatePr(reviewStore.dir, pr, { title, body });
  if (r?.error) throw new Error(r.error);
  await loadReview(reviewStore.dir, pr);
}

// Close (or reopen) the loaded PR. Closing maps to "delete" intent — GitHub PRs can't be hard-deleted.
export async function closePr() {
  const pr = reviewStore.meta?.pr; if (!pr) return;
  const ok = await confirmModal(`Close ${reviewStore.meta.num}? You can reopen it later.`, { title: 'Close pull request', okLabel: 'Close' });
  if (!ok) return;
  const r = await deck.forgeUpdatePr(reviewStore.dir, pr, { state: 'closed' });
  if (r?.error) { alertModal('Close failed:\n' + r.error); return; }
  await loadReview(reviewStore.dir); // closed → falls back to next open PR (or empty)
}

// Open the PR/MR on the git host in the system browser.
export function openPrOnHost() { if (reviewStore.meta?.url) deck.openExternal(reviewStore.meta.url); }
export function openUrl(url) { if (url) deck.openExternal(url); }

// Open the "connect to git host" modal for a project dir: detect the host from its remote,
// prompt for a PAT, validate + store it (main process), then reload the review.
// Guarded so the forced (no-auth) open and a manual open can't stack two modals.
let connectPrompting = false;
export async function connectGit(dir) {
  if (connectPrompting) return;
  connectPrompting = true;
  try {
    dir = dir || reviewStore.dir;
    let info = null;
    try { info = await deck.forgeHost(dir); } catch { /* not a git dir */ }
    const hosts = info?.hosts || [];
    if (!hosts.length) { alertModal('No GitHub/GitLab remote found here (or in child repos).'); return; }
    // Prompt for each host that isn't connected yet (a microservice parent can span several hosts).
    const pending = hosts.filter((h) => !h.connected);
    const targets = pending.length ? pending : hosts; // all connected → allow reconnect
    let changed = false;
    for (const h of targets) {
      const token = await promptText(`Connect ${h.host}`, {
        desc: h.connected
          ? `Reconnect ${h.host} (currently ${h.login || 'connected'}) — paste a new token.`
          : `Paste a Personal Access Token for ${h.host} — GitHub: Pull requests read+write · GitLab: api scope.`,
        placeholder: 'token',
      });
      if (!token) continue;
      const r = await deck.forgeConnect(h.host, token);
      if (r?.error) { alertModal(`Connect ${h.host} failed:\n` + r.error); continue; }
      changed = true;
    }
    if (changed) await loadReview(dir);
  } finally { connectPrompting = false; }
}

// —— composer / agent bridge (per active project) ——
// Build the prompt preamble that travels with a message when review threads are queued.
export function reviewContextText() {
  const cur = ctxFor(state.activeId);
  if (!cur.length) return '';
  const parts = cur.map((c) => `Review thread — ${c.file}:${c.line}\n${c.body}`);
  return 'Address these review comments (make the fix; I can then reply/resolve in the thread):\n\n' + parts.join('\n\n');
}
// After a message that carried review context is sent: mark those threads as taken by the agent and clear the queue.
export function consumeReviewCtx(session = 'local', pid = state.activeId) {
  if (!pid) return;
  ctxFor(pid).forEach((c) => {
    const t = reviewStore.threads.find((x) => x.id === c.id);
    if (t) t.agent = { session };
  });
  setCtx(pid, []);
}
