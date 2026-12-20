// Git-host (GitHub + GitLab) review integration core. Pure helpers (parseRemote, parsePatch,
// normalize*) are unit-tested; the network clients use fetch() in the main process with the
// per-host PAT from forge-auth (token never reaches the renderer). Returns a provider-agnostic
// review payload that the renderer's review store consumes directly.
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { basename, dirname, join } from 'node:path';
import { readdirSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { getToken, getLogin } from './forge-auth.js';

const exec = promisify(execFile);

// Logging (prefix [forge]) — never logs tokens/headers, only methods/URLs/statuses/counts.
const log = (...a) => console.log('[forge]', ...a);
const logErr = (...a) => console.error('[forge]', ...a);

// ── pure: remote URL → provider/owner/repo ────────────────────────────────
export function parseRemote(url) {
  if (!url) return null;
  let u = url.trim().replace(/\.git$/, '');
  let host, path, m;
  if ((m = /^git@([^:]+):(.+)$/.exec(u))) { host = m[1]; path = m[2]; }
  else if ((m = /^ssh:\/\/(?:[^@]+@)?([^/]+)\/(.+)$/.exec(u))) { host = m[1]; path = m[2]; }
  else if ((m = /^https?:\/\/(?:[^@/]+@)?([^/]+)\/(.+)$/.exec(u))) { host = m[1]; path = m[2]; }
  else return null;
  path = path.replace(/^\/+/, '');
  const segs = path.split('/').filter(Boolean);
  if (segs.length < 2) return null;
  const provider = host === 'github.com' ? 'github' : (host === 'gitlab.com' || /gitlab/i.test(host)) ? 'gitlab' : null;
  return {
    provider, host,
    owner: segs[0],
    repo: segs[segs.length - 1],
    projectPath: segs.join('/'), // GitLab supports nested groups
    slug: `${segs[0]}/${segs[segs.length - 1]}`,
  };
}

// ── pure: unified diff patch → line rows ({t,n,c} / hunk) ──────────────────
export function parsePatch(patch) {
  const out = [];
  if (!patch) return out;
  let nOld = 0, nNew = 0;
  for (const line of patch.split('\n')) {
    const h = /^(@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@)(.*)$/.exec(line);
    if (h) { nOld = +h[2]; nNew = +h[3]; out.push({ t: 'hunk', at: h[1], ctx: (h[4] || '').trim() }); continue; }
    if (line.startsWith('+') && !line.startsWith('+++')) { out.push({ t: 'add', n: nNew, c: line.slice(1) }); nNew++; }
    else if (line.startsWith('-') && !line.startsWith('---')) { out.push({ t: 'del', n: nOld, c: line.slice(1) }); nOld++; }
    else if (line.startsWith(' ')) { out.push({ t: 'ctx', n: nNew, c: line.slice(1) }); nOld++; nNew++; }
    // skip diff/index/--- /+++ /\ headers
  }
  return out;
}

// ── pure: helpers ──────────────────────────────────────────────────────────
const initials = (name) => (name || '?').split(/[\s._-]+/).filter(Boolean).slice(0, 2).map((s) => s[0].toUpperCase()).join('') || '?';
const hueFor = (name) => { let h = 0; for (const ch of (name || '')) h = (h * 31 + ch.charCodeAt(0)) % 360; return h; };
function rel(iso) {
  const t = Date.parse(iso);
  if (!t) return '';
  const mins = Math.round((Date.now() - t) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.round(hrs / 24);
  return days === 1 ? 'yesterday' : `${days}d ago`;
}
const stCode = (s) => ({ added: 'a', removed: 'd', modified: 'm', renamed: 'r' }[s] || (s || 'm')[0]);
function fileRow(path, status, add, del) {
  const dir = dirname(path);
  return { id: path, st: stCode(status), dir: dir === '.' ? '' : dir + '/', name: basename(path),
    stat: [add ? `+${add}` : '', del ? `−${del}` : ''].filter(Boolean).join(' ') };
}
function comment(authorLogin, body, createdAt, me) {
  const you = authorLogin && me && authorLogin.toLowerCase() === me.toLowerCase();
  return { who: you ? 'you' : 'rev', init: you ? 'W' : initials(authorLogin), hue: hueFor(authorLogin),
    name: authorLogin || 'unknown', time: rel(createdAt), createdAt: createdAt || '', text: body || '' };
}

// ── pure: GitHub normalizers (exported for tests) ──────────────────────────
export function normalizeGithubFiles(files) {
  const out = { files: [], diffs: {} };
  for (const f of files || []) {
    out.files.push(fileRow(f.filename, f.status, f.additions, f.deletions));
    out.diffs[f.filename] = parsePatch(f.patch);
  }
  return out;
}
export function normalizeGithubThreads(nodes, me) {
  return (nodes || []).map((t) => ({
    id: t.id,
    ref: { provider: 'github', threadId: t.id },
    file: t.path,
    line: t.line || t.originalLine || 1,
    side: t.diffSide === 'LEFT' ? 'del' : undefined,
    status: t.isResolved ? 'resolved' : t.isOutdated ? 'outdated' : 'open',
    comments: (t.comments?.nodes || []).map((c) => comment(c.author?.login, c.bodyText, c.createdAt, me)),
  })).filter((t) => t.comments.length);
}

// ── pure: GitLab normalizers (exported for tests) ──────────────────────────
export function normalizeGitlabChanges(changes) {
  const out = { files: [], diffs: {} };
  for (const c of changes || []) {
    const path = c.new_path || c.old_path;
    const status = c.new_file ? 'added' : c.deleted_file ? 'removed' : c.renamed_file ? 'renamed' : 'modified';
    out.files.push(fileRow(path, status));
    out.diffs[path] = parsePatch(c.diff);
  }
  return out;
}
export function normalizeGitlabDiscussions(discussions, iid, me) {
  const out = [];
  for (const d of discussions || []) {
    const notes = d.notes || [];
    const anchor = notes.find((n) => n.position) || null;
    if (!anchor) continue;
    const p = anchor.position || {};
    const range = p.line_range || {};
    const start = range.start || {};
    const end = range.end || {};
    const newLine = p.new_line || end.new_line || start.new_line;
    const oldLine = p.old_line || end.old_line || start.old_line;
    out.push({
      id: d.id,
      ref: { provider: 'gitlab', iid, discussion: d.id },
      file: p.new_path || p.old_path,
      line: newLine || oldLine || 1,
      side: newLine ? undefined : 'del',
      status: anchor.resolved ? 'resolved' : 'open',
      comments: notes.filter((n) => !n.system).map((n) => comment(n.author?.username, n.body, n.created_at, me)),
    });
  }
  return out;
}

function reviewActivityComment(id, author, createdAt, me) {
  if (!createdAt || sameLogin(author, me)) return null;
  return { id: String(id || `${author || 'unknown'}:${createdAt}`), author: author || 'unknown', createdAt };
}

export function normalizeGithubReviewActivity(data, me) {
  const pr = data?.repository?.pullRequest || {};
  const comments = [];
  const seen = new Set();
  const add = (entry) => {
    if (!entry || seen.has(entry.id)) return;
    seen.add(entry.id);
    comments.push(entry);
  };
  for (const node of pr.comments?.nodes || []) {
    add(reviewActivityComment(node.id, node.author?.login, node.createdAt, me));
  }
  for (const node of pr.reviews?.nodes || []) {
    if (String(node.body || '').trim()) {
      add(reviewActivityComment(node.id, node.author?.login, node.submittedAt, me));
    }
  }
  const threads = pr.reviewThreads?.nodes || [];
  for (const thread of threads) {
    for (const node of thread.comments?.nodes || []) {
      add(reviewActivityComment(node.id, node.author?.login, node.createdAt, me));
    }
  }
  comments.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  return {
    comments,
    unresolvedThreads: threads.filter((thread) => !thread.isResolved).length,
    hasConflicts: pr.mergeable === 'CONFLICTING',
  };
}

export function normalizeGitlabReviewActivity(discussions, me) {
  const comments = [];
  const seen = new Set();
  let unresolvedThreads = 0;
  for (const discussion of discussions || []) {
    const notes = (discussion.notes || []).filter((note) => !note.system);
    const anchored = notes.find((note) => note.position);
    if (anchored && !anchored.resolved) unresolvedThreads += 1;
    for (const note of notes) {
      const entry = reviewActivityComment(note.id, note.author?.username, note.created_at, me);
      if (!entry || seen.has(entry.id)) continue;
      seen.add(entry.id);
      comments.push(entry);
    }
  }
  comments.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  return { comments, unresolvedThreads };
}

// ── network ────────────────────────────────────────────────────────────────
async function gh(host, token, path, opts = {}) {
  const api = host === 'github.com' ? 'https://api.github.com' : `https://${host}/api/v3`;
  const method = opts.method || 'GET';
  log('GH', method, api + path);
  const res = await fetch(api + path, {
    method,
    signal: AbortSignal.timeout(30_000),
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'User-Agent': 'helmdeck',
      ...(opts.body ? { 'Content-Type': 'application/json' } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  log('GH', res.status, method, path);
  if (!res.ok) { const body = (await res.text()).slice(0, 180); logErr('GH error', res.status, body); throw new Error(`GitHub ${res.status}: ${body}`); }
  return res.status === 204 ? null : res.json();
}
async function ghRaw(host, token, path, opts = {}) {
  const api = host === 'github.com' ? 'https://api.github.com' : `https://${host}/api/v3`;
  const method = opts.method || 'GET';
  log('GH raw', method, api + path);
  const res = await fetch(api + path, {
    method,
    headers: { Authorization: `Bearer ${token}`, Accept: opts.accept || 'application/octet-stream', 'User-Agent': 'helmdeck' },
  });
  log('GH raw', res.status, method, path);
  if (!res.ok) { const body = (await res.text()).slice(0, 180); logErr('GH raw error', res.status, body); throw new Error(`GitHub ${res.status}: ${body}`); }
  return res;
}
async function ghGraphql(host, token, query, variables) {
  const api = host === 'github.com' ? 'https://api.github.com/graphql' : `https://${host}/api/graphql`;
  log('GH GraphQL', api, Object.keys(variables || {}).map((k) => `${k}=${variables[k]}`).join(' '));
  const res = await fetch(api, { method: 'POST',
    signal: AbortSignal.timeout(30_000),
    headers: { Authorization: `Bearer ${token}`, 'User-Agent': 'helmdeck', 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables }) });
  const j = await res.json();
  if (j.errors) { logErr('GH GraphQL errors', JSON.stringify(j.errors).slice(0, 300)); throw new Error('GitHub GraphQL: ' + JSON.stringify(j.errors).slice(0, 180)); }
  return j.data;
}
async function gl(host, token, path, opts = {}) {
  const base = host === 'gitlab.com' ? 'https://gitlab.com' : `https://${host}`;
  const method = opts.method || 'GET';
  log('GL', method, base + '/api/v4' + path);
  const res = await fetch(`${base}/api/v4${path}`, {
    method,
    signal: AbortSignal.timeout(30_000),
    headers: { 'PRIVATE-TOKEN': token, ...(opts.body ? { 'Content-Type': 'application/json' } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  log('GL', res.status, method, path);
  if (!res.ok) { const body = (await res.text()).slice(0, 180); logErr('GL error', res.status, body); throw new Error(`GitLab ${res.status}: ${body}`); }
  return res.status === 204 ? null : res.json();
}
async function glRaw(host, token, path, opts = {}) {
  const base = host === 'gitlab.com' ? 'https://gitlab.com' : `https://${host}`;
  const method = opts.method || 'GET';
  log('GL raw', method, base + '/api/v4' + path);
  const res = await fetch(`${base}/api/v4${path}`, {
    method,
    headers: { 'PRIVATE-TOKEN': token, Accept: opts.accept || 'application/octet-stream' },
  });
  log('GL raw', res.status, method, path);
  if (!res.ok) { const body = (await res.text()).slice(0, 180); logErr('GL raw error', res.status, body); throw new Error(`GitLab ${res.status}: ${body}`); }
  return res;
}
async function glAll(host, token, path) {
  const out = [];
  let page = 1;
  for (;;) {
    const sep = path.includes('?') ? '&' : '?';
    const pagePath = `${path}${sep}page=${page}`;
    const base = host === 'gitlab.com' ? 'https://gitlab.com' : `https://${host}`;
    log('GL', 'GET', base + '/api/v4' + pagePath);
    const res = await fetch(`${base}/api/v4${pagePath}`, { signal: AbortSignal.timeout(30_000), headers: { 'PRIVATE-TOKEN': token } });
    log('GL', res.status, 'GET', pagePath);
    if (!res.ok) {
      const body = (await res.text()).slice(0, 180);
      logErr('GL error', res.status, body);
      throw new Error(`GitLab ${res.status}: ${body}`);
    }
    const json = await res.json();
    if (Array.isArray(json)) out.push(...json);
    else if (json != null) out.push(json);
    const next = res.headers.get('x-next-page');
    if (!next) break;
    page = Number(next);
    if (!page) break;
  }
  return out;
}
const enc = (p) => encodeURIComponent(p);
const qs = (params) => {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(params || {})) {
    if (v != null && v !== '') s.set(k, String(v));
  }
  const out = s.toString();
  return out ? `?${out}` : '';
};

const THREADS_QUERY = `query($owner:String!,$repo:String!,$number:Int!){
  repository(owner:$owner,name:$repo){ pullRequest(number:$number){
    reviewThreads(first:100){ nodes{ id isResolved isOutdated path line originalLine diffSide
      comments(first:50){ nodes{ author{ login } bodyText createdAt } } } } } } }`;

const REVIEW_ACTIVITY_QUERY = `query($owner:String!,$repo:String!,$number:Int!){
  repository(owner:$owner,name:$repo){ pullRequest(number:$number){
    mergeable
    comments(first:100){ nodes{ id author{ login } createdAt } }
    reviews(first:100){ nodes{ id author{ login } submittedAt body } }
    reviewThreads(first:100){ nodes{ id isResolved
      comments(first:50){ nodes{ id author{ login } createdAt } } } }
  } } }`;

// Branch + origin of a checkout. Tolerant: returns empty strings when the dir is not a git repo.
async function repoInfo(dir) {
  let branch = '', remote = '';
  try { branch = (await exec('git', ['-C', dir, 'rev-parse', '--abbrev-ref', 'HEAD'], { maxBuffer: 1e7 })).stdout.trim(); } catch { /* not a repo */ }
  try { remote = (await exec('git', ['-C', dir, 'remote', 'get-url', 'origin'], { maxBuffer: 1e7 })).stdout.trim(); } catch { /* no origin */ }
  return { branch, remote };
}

async function git(dir, args) {
  const r = await exec('git', ['-C', dir, ...args], { maxBuffer: 20_000_000 });
  return `${r.stdout || ''}${r.stderr || ''}`.trim();
}

const isRepo = (dir) => { try { return existsSync(join(dir, '.git')); } catch { return false; } };

// Repos relevant to a project dir: the dir itself if it's a repo, otherwise its immediate child
// directories that are repos (a shared parent folder of microservices — work/ with svc-a, svc-b…).
function discoverRepos(dir) {
  if (!dir) return [];
  if (isRepo(dir)) return [{ dir, label: '' }];
  let names = [];
  try { names = readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name); }
  catch { return []; }
  return names.filter((n) => isRepo(join(dir, n))).sort().map((n) => ({ dir: join(dir, n), label: n }));
}

// Token validation on connect: returns the login or throws.
export async function validateToken(host, token) {
  const provider = host === 'github.com' ? 'github' : 'gitlab';
  log('validateToken', host, '(' + provider + ')');
  const login = provider === 'github' ? (await gh(host, token, '/user')).login : (await gl(host, token, '/user')).username;
  log('→ connected as', login);
  return login;
}

// Open PR/MR list entries (the picker source) — provider-agnostic
// { ref, num, title, branch, base, state, url, draft, author, mine }. `mine` is true when the
// authenticated user authored it (or when the login is unknown, so nothing is hidden by mistake).
const sameLogin = (a, me) => !!a && !!me && a.toLowerCase() === me.toLowerCase();
const ghPrItem = (p, ctx, dir, me) => ({ ref: { provider: 'github', host: ctx.host, dir, number: p.number },
  num: `#${p.number}`, title: p.title, branch: p.head?.ref || '', base: p.base?.ref || '', state: p.state || 'open',
  url: p.html_url, draft: !!p.draft, author: p.user?.login || '', mine: !me || sameLogin(p.user?.login, me) });
const glMrItem = (m, ctx, dir, me) => ({ ref: { provider: 'gitlab', host: ctx.host, dir, iid: m.iid },
  num: `!${m.iid}`, title: m.title, branch: m.source_branch || '', base: m.target_branch || '', state: m.state || 'opened',
  url: m.web_url, draft: !!(m.draft || m.work_in_progress), author: m.author?.username || '', mine: !me || sameLogin(m.author?.username, me) });

export function selectReviewForBranch(prs, branch, sel = null) {
  const list = Array.isArray(prs) ? prs : [];
  const explicit = sel?.number != null
    ? list.find((item) => item.ref?.number === sel.number)
    : sel?.iid != null
      ? list.find((item) => item.ref?.iid === sel.iid)
      : null;
  if (explicit) return explicit;
  return list.find((item) => item.branch === branch) || null;
}

// Review of ONE repo. label '' → no prefix (single repo); otherwise files/diffs/threads are
// namespaced under the repo folder and each thread ref carries its repoDir for reply/resolve.
// sel (optional) picks a specific PR/MR by { number } / { iid }. Without it, only the current
// branch's PR/MR is eligible; another open review must never be selected implicitly.
async function reviewOneRepo(repoDir, label, sel) {
  const { branch, remote } = await repoInfo(repoDir);
  const ctx = parseRemote(remote);
  if (!ctx || !ctx.provider) return { status: 'unsupported', host: ctx?.host || null };
  const token = getToken(ctx.host);
  if (!token) return { status: 'no-auth', host: ctx.host };
  const me = getLogin(ctx.host);
  let out, prs;
  if (ctx.provider === 'github') {
    const pulls = await gh(ctx.host, token, `/repos/${ctx.owner}/${ctx.repo}/pulls?state=open&per_page=100`);
    prs = (pulls || []).map((p) => ghPrItem(p, ctx, repoDir, me));
    const selected = selectReviewForBranch(prs, branch, sel);
    const pr = selected ? pulls.find((item) => item.number === selected.ref.number) : null;
    log('GH', ctx.slug, 'open PRs:', pulls.length, '· mine', prs.filter((p) => p.mine).length, '· branch', branch, '· sel', sel?.number || '—', '→', pr ? '#' + pr.number : 'none');
    if (!pr) return { status: 'no-pr', host: ctx.host, prs };
    const [files, data] = await Promise.all([
      gh(ctx.host, token, `/repos/${ctx.owner}/${ctx.repo}/pulls/${pr.number}/files?per_page=100`),
      ghGraphql(ctx.host, token, THREADS_QUERY, { owner: ctx.owner, repo: ctx.repo, number: pr.number }),
    ]);
    const { files: rvFiles, diffs } = normalizeGithubFiles(files);
    const threads = normalizeGithubThreads(data?.repository?.pullRequest?.reviewThreads?.nodes, me);
    out = { status: 'ok', meta: prMeta(pr, ctx, pr.head?.ref || branch, rvFiles, repoDir), files: rvFiles, diffs, threads };
  } else {
    const mrs = await gl(ctx.host, token, `/projects/${enc(ctx.projectPath)}/merge_requests?state=opened&per_page=100`);
    prs = (mrs || []).map((m) => glMrItem(m, ctx, repoDir, me));
    const selected = selectReviewForBranch(prs, branch, sel);
    let mr = selected ? mrs.find((item) => item.iid === selected.ref.iid) : null;
    // An explicitly picked MR may be merged/closed (opened from the MR list), so fetch it directly.
    if (!mr && sel?.iid != null) mr = await gl(ctx.host, token, `/projects/${enc(ctx.projectPath)}/merge_requests/${sel.iid}`);
    log('GL', ctx.slug, 'open MRs:', mrs.length, '· mine', prs.filter((p) => p.mine).length, '· branch', branch, '· sel', sel?.iid || '—', '→', mr ? '!' + mr.iid : 'none');
    if (!mr) return { status: 'no-pr', host: ctx.host, prs };
    const [changes, discussions] = await Promise.all([
      gl(ctx.host, token, `/projects/${enc(ctx.projectPath)}/merge_requests/${mr.iid}/changes`),
      glAll(ctx.host, token, `/projects/${enc(ctx.projectPath)}/merge_requests/${mr.iid}/discussions?per_page=100`),
    ]);
    const { files: rvFiles, diffs } = normalizeGitlabChanges(changes.changes);
    const threads = normalizeGitlabDiscussions(discussions, mr.iid, me);
    out = { status: 'ok', meta: mrMeta(mr, ctx, mr.source_branch || branch, rvFiles, repoDir), files: rvFiles, diffs, threads };
  }
  out.prs = prs;
  out.threads.forEach((t) => { t.ref = { ...t.ref, dir: repoDir }; }); // reply/resolve target this repo
  if (label) {
    const pre = label + '/';
    out.files = out.files.map((f) => ({ ...f, id: pre + f.id, dir: pre + f.dir }));
    const d = {}; for (const k of Object.keys(out.diffs)) d[pre + k] = out.diffs[k]; out.diffs = d;
    out.threads = out.threads.map((t) => ({ ...t, file: pre + t.file }));
  }
  return out;
}

// Main entry: a single repo, or a parent folder of microservice repos (aggregated).
// sel — for a single repo: a PR/MR ref ({number}/{iid}); for a multi-repo parent: a map keyed by
// repo label ({ [label]: ref }) so each service's PR/MR is picked independently.
export async function getReview(dir, sel) {
  const repos = discoverRepos(dir);
  log('getReview', dir, '· repos:', repos.map((r) => r.label || basename(r.dir)).join(', ') || 'none');
  if (!repos.length) return { status: 'unsupported', host: null };
  if (repos.length === 1) {
    return reviewOneRepo(repos[0].dir, repos[0].label, sel)
      .catch((e) => { logErr('getReview failed:', e.message || e); return { status: 'error', error: String(e.message || e) }; });
  }
  // aggregate child repos — each picks its own PR/MR from sel[label]
  const results = await Promise.all(repos.map((r) =>
    reviewOneRepo(r.dir, r.label, sel?.[r.label]).then((res) => ({ r, res }))
      .catch((e) => { logErr('repo failed', r.label, e.message || e); return { r, res: { status: 'error', error: String(e.message || e) } }; })));
  const files = [], threads = [], diffs = {}, needAuth = [], repoList = [];
  let prCount = 0;
  for (const { r, res } of results) {
    const entry = { label: r.label, dir: r.dir, host: res.host || null, status: res.status, prs: res.prs || [] };
    if (res.status === 'ok') {
      files.push(...res.files); threads.push(...res.threads); Object.assign(diffs, res.diffs); prCount++;
      entry.pr = res.meta?.pr || null; entry.num = res.meta?.num || ''; entry.title = res.meta?.rawTitle || '';
      entry.branch = res.meta?.branch || ''; entry.base = res.meta?.base || ''; entry.url = res.meta?.url || '';
    } else if (res.status === 'no-auth' && res.host && !needAuth.includes(res.host)) needAuth.push(res.host);
    repoList.push(entry);
  }
  const anyPrs = repoList.some((e) => e.prs.length);
  log('→ aggregate ·', prCount, 'PRs ·', files.length, 'files ·', threads.length, 'threads · needAuth:', needAuth.join(',') || '—');
  if (files.length || threads.length || anyPrs) {
    const meta = { title: `${prCount} open PR${prCount === 1 ? '' : 's'} · ${repos.length} repos`, branch: '', base: '', files: files.length, commits: 0, add: 0, del: 0 };
    return { status: 'ok', multi: true, meta, files, diffs, threads, repos: repoList, prs: repoList.flatMap((e) => e.prs), needAuth };
  }
  if (needAuth.length) return { status: 'no-auth', multi: true, host: needAuth[0], needAuth, repos: repoList };
  return { status: 'no-pr', multi: true, repos: repoList };
}

async function branchReviewActivityOne(repoDir, label) {
  const { branch, remote } = await repoInfo(repoDir);
  const ctx = parseRemote(remote);
  if (!branch || branch === 'HEAD') return { status: 'detached', label, dir: repoDir };
  if (!ctx || !ctx.provider) return { status: 'unsupported', label, dir: repoDir, host: ctx?.host || null };
  const token = getToken(ctx.host);
  if (!token) return { status: 'no-auth', label, dir: repoDir, host: ctx.host };
  const me = getLogin(ctx.host);

  if (ctx.provider === 'github') {
    const pulls = await gh(ctx.host, token, `/repos/${ctx.owner}/${ctx.repo}/pulls?state=open&per_page=100`);
    const pr = (pulls || []).find((item) => item.head?.ref === branch);
    if (!pr) return { status: 'no-pr', label, dir: repoDir, host: ctx.host, branch };
    const data = await ghGraphql(ctx.host, token, REVIEW_ACTIVITY_QUERY, {
      owner: ctx.owner, repo: ctx.repo, number: pr.number,
    });
    return {
      status: 'ok', label, dir: repoDir, host: ctx.host,
      review: {
        provider: 'github', num: `#${pr.number}`, title: pr.title || '', url: pr.html_url || '',
        branch, base: pr.base?.ref || 'main', ...normalizeGithubReviewActivity(data, me),
      },
    };
  }

  const mrs = await gl(ctx.host, token, `/projects/${enc(ctx.projectPath)}/merge_requests?state=opened&per_page=100`);
  const mr = (mrs || []).find((item) => item.source_branch === branch);
  if (!mr) return { status: 'no-pr', label, dir: repoDir, host: ctx.host, branch };
  const discussions = await glAll(ctx.host, token, `/projects/${enc(ctx.projectPath)}/merge_requests/${mr.iid}/discussions?per_page=100`);
  return {
    status: 'ok', label, dir: repoDir, host: ctx.host,
    review: {
      provider: 'gitlab', num: `!${mr.iid}`, title: mr.title || '', url: mr.web_url || '',
      branch, base: mr.target_branch || 'main', hasConflicts: mr.has_conflicts === true,
      ...normalizeGitlabReviewActivity(discussions, me),
    },
  };
}

export async function getBranchReviewActivity(dir) {
  const repos = discoverRepos(dir);
  if (!repos.length) return { status: 'unsupported', reviews: [], errors: [] };
  const results = await Promise.all(repos.map((repo) =>
    branchReviewActivityOne(repo.dir, repo.label)
      .catch((error) => ({ status: 'error', label: repo.label, dir: repo.dir, error: String(error?.message || error) }))));
  const reviews = results.filter((result) => result.status === 'ok').map((result) => ({
    ...result.review,
    label: result.label || '',
    dir: result.dir,
  }));
  const errors = results.filter((result) => result.status === 'error').map((result) => result.error);
  const needsAuth = results.some((result) => result.status === 'no-auth');
  return {
    status: reviews.length ? 'ok' : errors.length ? 'error' : needsAuth ? 'no-auth' : 'no-pr',
    reviews,
    errors,
  };
}

// ── GitLab merge request list / detail (GraphQL) ───────────────────────────
async function glGraphql(host, token, query, variables) {
  const base = host === 'gitlab.com' ? 'https://gitlab.com' : `https://${host}`;
  log('GL GraphQL', base + '/api/graphql', Object.keys(variables || {}).join(','));
  const res = await fetch(`${base}/api/graphql`, { method: 'POST',
    signal: AbortSignal.timeout(30_000),
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables }) });
  if (!res.ok) { const body = (await res.text()).slice(0, 180); logErr('GL GraphQL error', res.status, body); throw new Error(`GitLab ${res.status}: ${body}`); }
  const j = await res.json();
  if (j.errors?.length) {
    logErr('GL GraphQL errors', JSON.stringify(j.errors).slice(0, 300));
    throw new Error('GitLab GraphQL: ' + j.errors.map((e) => e.message).join('; ').slice(0, 180));
  }
  return j.data;
}

const GL_MR_FIELDS = `iid title webUrl createdAt updatedAt draft conflicts state sourceBranch targetBranch
  detailedMergeStatus userNotesCount approved approvalsRequired approvalsLeft
  resolvableDiscussionsCount resolvedDiscussionsCount
  author { username name } approvedBy { nodes { username } }
  reviewers { nodes { id username name mergeRequestInteraction { reviewState approved } } }
  headPipeline { status }`;

export const MR_STATES = ['opened', 'merged', 'closed', 'all'];

// One request returns the per-state counts (tab badges) plus the selected tab's list.
// scope 'review' = MRs where I'm a reviewer; anything else = MRs I authored.
export function mergeRequestListQuery(scope, state) {
  const who = scope === 'review' ? 'reviewerUsername: $me' : 'authorUsername: $me';
  const filter = (s) => (s === 'all' ? who : `${who}, state: ${s}`);
  const counts = MR_STATES.map((s) => `${s}: mergeRequests(${filter(s)}) { count }`).join(' ');
  return `query($path: ID!, $me: String!) { project(fullPath: $path) { ${counts}
    list: mergeRequests(${filter(state)}, first: 100, sort: CREATED_DESC) { pageInfo { hasNextPage } nodes { ${GL_MR_FIELDS} } } } }`;
}

export function normalizeGitlabMergeRequest(node, { host, dir, label = '' }) {
  const iid = Number(node.iid);
  return {
    ref: { provider: 'gitlab', host, dir, iid }, num: `!${iid}`, title: node.title || '', url: node.webUrl || '', repo: label,
    state: node.state || '', draft: !!node.draft, conflicts: !!node.conflicts,
    branch: node.sourceBranch || '', base: node.targetBranch || '', createdAt: node.createdAt || '', updatedAt: node.updatedAt || '',
    author: { username: node.author?.username || '', name: node.author?.name || node.author?.username || '' },
    reviewers: (node.reviewers?.nodes || []).map((r) => ({
      id: r.id, username: r.username, name: r.name || r.username,
      state: String(r.mergeRequestInteraction?.reviewState || '').toLowerCase(), approved: !!r.mergeRequestInteraction?.approved,
    })),
    pipeline: String(node.headPipeline?.status || '').toLowerCase(),
    approvals: { approved: !!node.approved, required: node.approvalsRequired || 0, left: node.approvalsLeft || 0,
      by: (node.approvedBy?.nodes || []).map((u) => u.username) },
    threads: { resolvable: node.resolvableDiscussionsCount || 0, resolved: node.resolvedDiscussionsCount || 0 },
    notes: node.userNotesCount || 0,
    mergeStatus: String(node.detailedMergeStatus || '').toLowerCase(),
  };
}

// All discussions of an MR (general comments, diff threads and system events) in timeline order.
export function normalizeMergeRequestDiscussions(discussions, iid) {
  return (discussions || []).map((d) => {
    const notes = d.notes || [];
    const resolvable = notes.filter((n) => n.resolvable);
    const position = notes.find((n) => n.position)?.position;
    return {
      id: d.id, ref: { provider: 'gitlab', iid, discussion: d.id },
      system: notes.length > 0 && notes.every((n) => n.system),
      resolvable: resolvable.length > 0, resolved: resolvable.length > 0 && resolvable.every((n) => n.resolved),
      file: position ? position.new_path || position.old_path || '' : '', line: position ? position.new_line || position.old_line || null : null,
      createdAt: notes[0]?.created_at || '',
      notes: notes.map((n) => ({ id: n.id, author: n.author?.username || '', name: n.author?.name || n.author?.username || '',
        body: n.body || '', createdAt: n.created_at || '', system: !!n.system })),
    };
  });
}

// GitLab context of one checkout; throws a readable error for anything that can't be queried.
async function gitlabRepo(dir) {
  const { remote } = await repoInfo(dir);
  const ctx = parseRemote(remote);
  if (ctx?.provider !== 'gitlab') throw new Error('Merge requests are available for GitLab repositories only.');
  const token = getToken(ctx.host);
  if (!token) throw new Error(`Connect ${ctx.host} first.`);
  return { ctx, token, me: getLogin(ctx.host) };
}

async function mergeRequestsOneRepo({ dir, label }, scope, state) {
  const { remote } = await repoInfo(dir);
  const ctx = parseRemote(remote);
  if (ctx?.provider !== 'gitlab') return { status: 'unsupported', host: ctx?.host || null };
  const token = getToken(ctx.host);
  if (!token) return { status: 'no-auth', host: ctx.host };
  const me = getLogin(ctx.host);
  if (!me) return { status: 'error', error: `No GitLab username stored for ${ctx.host}; reconnect the account.` };
  const project = (await glGraphql(ctx.host, token, mergeRequestListQuery(scope, state), { path: ctx.projectPath, me }))?.project;
  if (!project) return { status: 'error', error: `GitLab project ${ctx.projectPath} was not found.` };
  return {
    status: 'ok', host: ctx.host, me,
    counts: Object.fromEntries(MR_STATES.map((s) => [s, project[s]?.count || 0])),
    items: (project.list?.nodes || []).map((node) => normalizeGitlabMergeRequest(node, { host: ctx.host, dir, label })),
    more: !!project.list?.pageInfo?.hasNextPage,
  };
}

// MR list of a checkout (or every repo under a microservices parent folder), newest first.
export async function listMergeRequests(dir, { scope = 'authored', state = 'opened' } = {}) {
  const tab = MR_STATES.includes(state) ? state : 'opened';
  const repos = discoverRepos(dir);
  if (!repos.length) return { status: 'unsupported', host: null };
  const results = await Promise.all(repos.map((repo) => mergeRequestsOneRepo(repo, scope, tab)
    .catch((e) => ({ status: 'error', error: String(e.message || e) }))));
  const ok = results.filter((r) => r.status === 'ok');
  const errors = results.filter((r) => r.status === 'error').map((r) => r.error);
  if (!ok.length) return results.find((r) => r.status === 'no-auth') || (errors.length ? { status: 'error', error: errors[0] } : results[0]);
  return {
    status: 'ok', host: ok[0].host, me: ok[0].me, errors,
    counts: Object.fromEntries(MR_STATES.map((s) => [s, ok.reduce((sum, r) => sum + r.counts[s], 0)])),
    items: ok.flatMap((r) => r.items).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)),
    more: ok.some((r) => r.more),
  };
}

export async function getMergeRequest(dir, iid) {
  const { ctx, token, me } = await gitlabRepo(dir);
  const [data, discussions] = await Promise.all([
    glGraphql(ctx.host, token, `query($path: ID!, $iid: String!) { project(fullPath: $path) { mergeRequest(iid: $iid) { description ${GL_MR_FIELDS} } } }`,
      { path: ctx.projectPath, iid: String(iid) }),
    glAll(ctx.host, token, `/projects/${enc(ctx.projectPath)}/merge_requests/${iid}/discussions?per_page=100`),
  ]);
  const node = data?.project?.mergeRequest;
  if (!node) throw new Error(`Merge request !${iid} was not found.`);
  return {
    status: 'ok', me,
    mr: { ...normalizeGitlabMergeRequest(node, { host: ctx.host, dir }), description: node.description || '' },
    discussions: normalizeMergeRequestDiscussions(discussions, Number(iid)),
  };
}

// Ask a reviewer to review again (GitLab's "Re-request review").
export async function rerequestReview(dir, iid, userId) {
  const { ctx, token } = await gitlabRepo(dir);
  const data = await glGraphql(ctx.host, token,
    'mutation($path: ID!, $iid: String!, $user: UserID!) { mergeRequestReviewerRereview(input: { projectPath: $path, iid: $iid, userId: $user }) { errors } }',
    { path: ctx.projectPath, iid: String(iid), user: userId });
  const errors = data?.mergeRequestReviewerRereview?.errors || [];
  if (errors.length) throw new Error(errors.join('; '));
  return { ok: true };
}

function prMeta(pr, ctx, branch, files, dir) {
  return { title: `#${pr.number} · ${pr.title}`, num: `#${pr.number}`, rawTitle: pr.title, body: pr.body || '',
    branch, base: pr.base?.ref || 'main', state: pr.state || 'open',
    files: files.length, commits: pr.commits || 0, add: 0, del: 0, url: pr.html_url,
    pr: { provider: 'github', host: ctx.host, dir, number: pr.number } };
}
function mrMeta(mr, ctx, branch, files, dir) {
  return { title: `!${mr.iid} · ${mr.title}`, num: `!${mr.iid}`, rawTitle: mr.title, body: mr.description || '',
    branch, base: mr.target_branch || 'main', state: mr.state || 'opened',
    files: files.length, commits: 0, add: 0, del: 0, url: mr.web_url,
    pr: { provider: 'gitlab', host: ctx.host, dir, iid: mr.iid } };
}

export async function postReply(dir, ref, body) {
  const { remote } = await repoInfo(ref?.dir || dir); // ref.dir points at the specific repo (multi-repo parent)
  const ctx = parseRemote(remote);
  const token = getToken(ctx.host);
  log('reply', ctx.provider, JSON.stringify(ref));
  if (ctx.provider === 'github') {
    await ghGraphql(ctx.host, token,
      `mutation($id:ID!,$body:String!){ addPullRequestReviewThreadReply(input:{pullRequestReviewThreadId:$id, body:$body}){ comment{ id } } }`,
      { id: ref.threadId, body });
  } else {
    await gl(ctx.host, token, `/projects/${enc(ctx.projectPath)}/merge_requests/${ref.iid}/discussions/${ref.discussion}/notes`,
      { method: 'POST', body: { body } });
  }
  return { ok: true };
}

export async function resolveThread(dir, ref, resolved = true) {
  const { remote } = await repoInfo(ref?.dir || dir);
  const ctx = parseRemote(remote);
  const token = getToken(ctx.host);
  log('resolve', ctx.provider, resolved, JSON.stringify(ref));
  if (ctx.provider === 'github') {
    const mut = resolved ? 'resolveReviewThread' : 'unresolveReviewThread';
    await ghGraphql(ctx.host, token, `mutation($id:ID!){ ${mut}(input:{threadId:$id}){ thread{ isResolved } } }`, { id: ref.threadId });
  } else {
    await gl(ctx.host, token, `/projects/${enc(ctx.projectPath)}/merge_requests/${ref.iid}/discussions/${ref.discussion}?resolved=${resolved}`,
      { method: 'PUT' });
  }
  return { ok: true };
}

// Resolve provider context + token for a single checkout. Throws with a readable message when the
// remote is unsupported or the host isn't connected — callers surface it to the user.
async function ctxOf(dir) {
  const { branch, remote } = await repoInfo(dir);
  const ctx = parseRemote(remote);
  if (!ctx || !ctx.provider) throw new Error(`No supported GitHub/GitLab remote in ${dir || '(no dir)'}`);
  const token = getToken(ctx.host);
  if (!token) throw new Error(`Not connected to ${ctx.host} — add a token first`);
  return { ctx, token, branch };
}

// Candidate base/source branches for a repo (remote branches via the host API) + the current
// branch. Tolerant: returns an empty list (never throws) so the UI can fall back to a free input.
export async function listBranches(dir) {
  const { branch, remote } = await repoInfo(dir);
  const ctx = parseRemote(remote);
  if (!ctx || !ctx.provider) return { branches: [], current: branch };
  const token = getToken(ctx.host);
  if (!token) return { branches: [], current: branch };
  try {
    let branches;
    if (ctx.provider === 'github') {
      const bs = await gh(ctx.host, token, `/repos/${ctx.owner}/${ctx.repo}/branches?per_page=100`);
      branches = (bs || []).map((b) => b.name);
    } else {
      const bs = await gl(ctx.host, token, `/projects/${enc(ctx.projectPath)}/repository/branches?per_page=100`);
      branches = (bs || []).map((b) => b.name);
    }
    log('listBranches', ctx.slug, '·', branches.length, 'branches · current', branch);
    return { branches, current: branch };
  } catch (e) { logErr('listBranches failed', e.message || e); return { branches: [], current: branch }; }
}

// Local git branch sync helpers for agents. These intentionally use the checkout's configured
// origin credentials (SSH / credential helper), not the GitHub/GitLab API token.
export async function branchStatus(dir, remoteName = 'origin') {
  const current = await git(dir, ['rev-parse', '--abbrev-ref', 'HEAD']).catch(() => '');
  const refs = await git(dir, ['for-each-ref', '--format=%(refname:short)%09%(upstream:short)%09%(objectname:short)', 'refs/heads', `refs/remotes/${remoteName}`]).catch(() => '');
  const local = [];
  const origin = [];
  for (const line of refs.split('\n').map((s) => s.trim()).filter(Boolean)) {
    const [name, upstream = '', sha = ''] = line.split('\t');
    if (!name || name === `${remoteName}/HEAD`) continue;
    if (name.startsWith(`${remoteName}/`)) origin.push({ name: name.slice(remoteName.length + 1), sha });
    else local.push({ name, upstream, sha });
  }
  const originByName = new Map(origin.map((b) => [b.name, b]));
  for (const b of local) {
    const o = originByName.get(b.name);
    b.origin = o ? `${remoteName}/${o.name}` : '';
    b.sync = o ? (o.sha === b.sha ? 'same' : 'different') : 'missing';
    if (o) {
      try {
        const counts = await git(dir, ['rev-list', '--left-right', '--count', `${b.name}...${remoteName}/${b.name}`]);
        const [ahead, behind] = counts.split(/\s+/).map((n) => Number(n) || 0);
        Object.assign(b, { ahead, behind, sync: ahead && behind ? 'diverged' : ahead ? 'ahead' : behind ? 'behind' : 'same' });
      } catch { /* shallow / missing refs; sha comparison above is still useful */ }
    }
  }
  return { current, remote: remoteName, local, origin };
}

export async function fetchOrigin(dir, { remote = 'origin', prune = true } = {}) {
  const args = ['fetch'];
  if (prune) args.push('--prune');
  args.push(remote);
  const out = await git(dir, args);
  return { ok: true, remote, out };
}

export async function pushOriginBranch(dir, { branch, remote = 'origin', setUpstream = true, forceWithLease = false } = {}) {
  const current = await git(dir, ['rev-parse', '--abbrev-ref', 'HEAD']);
  const src = branch || current;
  if (!src || src === 'HEAD') throw new Error('Cannot push: checkout is detached or branch is unknown');
  const args = ['push'];
  if (forceWithLease) args.push('--force-with-lease');
  if (setUpstream) args.push('-u', remote, src);
  else args.push(remote, `${src}:${src}`);
  const out = await git(dir, args);
  return { ok: true, remote, branch: src, out };
}

const workflowItem = (w, ctx) => ({
  id: w.id,
  name: w.name,
  path: w.path,
  state: w.state,
  url: w.html_url,
  ref: { provider: 'github', host: ctx.host, workflow: w.id },
});
const ghRunItem = (r, ctx, dir) => ({
  id: r.id,
  provider: 'github',
  title: r.display_title || r.name || String(r.id),
  workflow: r.name || '',
  workflowId: r.workflow_id,
  refName: r.head_branch || '',
  sha: r.head_sha || '',
  status: r.status || '',
  conclusion: r.conclusion || '',
  createdAt: r.created_at || '',
  updatedAt: r.updated_at || '',
  url: r.html_url || '',
  ref: { provider: 'github', host: ctx.host, dir, runId: r.id },
});
const glPipelineItem = (p, ctx, dir) => ({
  id: p.id,
  provider: 'gitlab',
  title: `Pipeline #${p.id}`,
  refName: p.ref || '',
  sha: p.sha || '',
  status: p.status || '',
  conclusion: p.status || '',
  createdAt: p.created_at || '',
  updatedAt: p.updated_at || '',
  url: p.web_url || '',
  ref: { provider: 'gitlab', host: ctx.host, dir, pipelineId: p.id },
});
const ghJobItem = (j, ctx, dir, runId) => ({
  id: j.id,
  provider: 'github',
  name: j.name,
  status: j.status || '',
  conclusion: j.conclusion || '',
  startedAt: j.started_at || '',
  completedAt: j.completed_at || '',
  url: j.html_url || '',
  steps: j.steps || [],
  ref: { provider: 'github', host: ctx.host, dir, runId, jobId: j.id },
});
const glJobItem = (j, ctx, dir, pipelineId) => ({
  id: j.id,
  provider: 'gitlab',
  name: j.name,
  stage: j.stage || '',
  status: j.status || '',
  conclusion: j.status || '',
  startedAt: j.started_at || '',
  completedAt: j.finished_at || '',
  url: j.web_url || '',
  artifacts: j.artifacts || [],
  artifactsFile: j.artifacts_file || null,
  ref: { provider: 'gitlab', host: ctx.host, dir, pipelineId, jobId: j.id },
});
const safeFilePart = (s) => String(s || 'artifact').replace(/[^\w.-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 120) || 'artifact';
function artifactOutputPath(name, ext, outDir) {
  const dir = outDir || join(homedir(), 'Downloads', 'Helmdeck Artifacts');
  mkdirSync(dir, { recursive: true });
  return join(dir, `${safeFilePart(name)}${ext}`);
}
async function writeResponseFile(res, path) {
  const buf = Buffer.from(await res.arrayBuffer());
  writeFileSync(path, buf);
  return { path, bytes: buf.byteLength };
}

export async function listPipelineDefinitions(dir) {
  const { ctx, token } = await ctxOf(dir);
  if (ctx.provider === 'github') {
    const r = await gh(ctx.host, token, `/repos/${ctx.owner}/${ctx.repo}/actions/workflows?per_page=100`);
    return { provider: 'github', definitions: (r.workflows || []).map((w) => workflowItem(w, ctx)) };
  }
  return { provider: 'gitlab', definitions: [], note: 'GitLab CI pipelines are created from .gitlab-ci.yml; there is no separate workflow list endpoint.' };
}

export async function listPipelines(dir, { ref, status, limit = 20 } = {}) {
  const { ctx, token, branch } = await ctxOf(dir);
  const perPage = Math.max(1, Math.min(Number(limit) || 20, 100));
  if (ctx.provider === 'github') {
    const r = await gh(ctx.host, token, `/repos/${ctx.owner}/${ctx.repo}/actions/runs${qs({ per_page: perPage, branch: ref, status })}`);
    return { provider: 'github', current: branch, pipelines: (r.workflow_runs || []).map((p) => ghRunItem(p, ctx, dir)) };
  }
  const ps = await gl(ctx.host, token, `/projects/${enc(ctx.projectPath)}/pipelines${qs({ per_page: perPage, ref, status })}`);
  return { provider: 'gitlab', current: branch, pipelines: (ps || []).map((p) => glPipelineItem(p, ctx, dir)) };
}

export async function getPipeline(dir, ref) {
  const targetDir = ref?.dir || dir;
  const { ctx, token } = await ctxOf(targetDir);
  if (ctx.provider === 'github') {
    const runId = ref?.runId || ref?.id;
    if (!runId) throw new Error('GitHub pipeline ref must include runId');
    const run = await gh(ctx.host, token, `/repos/${ctx.owner}/${ctx.repo}/actions/runs/${runId}`);
    const jobs = await listPipelineJobs(targetDir, { ...ref, runId });
    return { provider: 'github', pipeline: ghRunItem(run, ctx, targetDir), jobs: jobs.jobs };
  }
  const pipelineId = ref?.pipelineId || ref?.id;
  if (!pipelineId) throw new Error('GitLab pipeline ref must include pipelineId');
  const p = await gl(ctx.host, token, `/projects/${enc(ctx.projectPath)}/pipelines/${pipelineId}`);
  const jobs = await listPipelineJobs(targetDir, { ...ref, pipelineId });
  return { provider: 'gitlab', pipeline: glPipelineItem(p, ctx, targetDir), jobs: jobs.jobs };
}

export async function runPipeline(dir, { workflow, ref, inputs, variables } = {}) {
  const { ctx, token, branch } = await ctxOf(dir);
  const targetRef = ref || branch;
  if (!targetRef || targetRef === 'HEAD') throw new Error('Pipeline ref is required');
  if (ctx.provider === 'github') {
    if (!workflow) throw new Error('GitHub workflow id/path is required');
    await gh(ctx.host, token, `/repos/${ctx.owner}/${ctx.repo}/actions/workflows/${encodeURIComponent(workflow)}/dispatches`,
      { method: 'POST', body: { ref: targetRef, inputs: inputs || {} } });
    return { ok: true, provider: 'github', ref: targetRef, workflow, message: `Dispatched ${workflow} on ${targetRef}` };
  }
  const body = { ref: targetRef };
  const vars = variables || inputs || {};
  if (vars && Object.keys(vars).length) body.variables = Object.entries(vars).map(([key, value]) => ({ key, value: String(value) }));
  const p = await gl(ctx.host, token, `/projects/${enc(ctx.projectPath)}/pipeline`, { method: 'POST', body });
  return { ok: true, provider: 'gitlab', pipeline: glPipelineItem(p, ctx, dir) };
}

export async function retryPipeline(dir, ref, { failedOnly = false } = {}) {
  const targetDir = ref?.dir || dir;
  const { ctx, token } = await ctxOf(targetDir);
  if (ctx.provider === 'github') {
    const runId = ref?.runId || ref?.id;
    if (!runId) throw new Error('GitHub pipeline ref must include runId');
    const suffix = failedOnly ? 'rerun-failed-jobs' : 'rerun';
    await gh(ctx.host, token, `/repos/${ctx.owner}/${ctx.repo}/actions/runs/${runId}/${suffix}`, { method: 'POST' });
    return { ok: true, provider: 'github', runId, message: failedOnly ? 'Re-running failed jobs.' : 'Re-running pipeline.' };
  }
  const pipelineId = ref?.pipelineId || ref?.id;
  if (!pipelineId) throw new Error('GitLab pipeline ref must include pipelineId');
  const p = await gl(ctx.host, token, `/projects/${enc(ctx.projectPath)}/pipelines/${pipelineId}/retry`, { method: 'POST' });
  return { ok: true, provider: 'gitlab', pipeline: glPipelineItem(p, ctx, targetDir) };
}

export async function cancelPipeline(dir, ref) {
  const targetDir = ref?.dir || dir;
  const { ctx, token } = await ctxOf(targetDir);
  if (ctx.provider === 'github') {
    const runId = ref?.runId || ref?.id;
    if (!runId) throw new Error('GitHub pipeline ref must include runId');
    await gh(ctx.host, token, `/repos/${ctx.owner}/${ctx.repo}/actions/runs/${runId}/cancel`, { method: 'POST' });
    return { ok: true, provider: 'github', runId, message: 'Cancel requested.' };
  }
  const pipelineId = ref?.pipelineId || ref?.id;
  if (!pipelineId) throw new Error('GitLab pipeline ref must include pipelineId');
  const p = await gl(ctx.host, token, `/projects/${enc(ctx.projectPath)}/pipelines/${pipelineId}/cancel`, { method: 'POST' });
  return { ok: true, provider: 'gitlab', pipeline: glPipelineItem(p, ctx, targetDir) };
}

export async function listPipelineJobs(dir, ref) {
  const targetDir = ref?.dir || dir;
  const { ctx, token } = await ctxOf(targetDir);
  if (ctx.provider === 'github') {
    const runId = ref?.runId || ref?.id;
    if (!runId) throw new Error('GitHub pipeline ref must include runId');
    const r = await gh(ctx.host, token, `/repos/${ctx.owner}/${ctx.repo}/actions/runs/${runId}/jobs?per_page=100`);
    return { provider: 'github', jobs: (r.jobs || []).map((j) => ghJobItem(j, ctx, targetDir, runId)) };
  }
  const pipelineId = ref?.pipelineId || ref?.id;
  if (!pipelineId) throw new Error('GitLab pipeline ref must include pipelineId');
  const jobs = await gl(ctx.host, token, `/projects/${enc(ctx.projectPath)}/pipelines/${pipelineId}/jobs?per_page=100`);
  return { provider: 'gitlab', jobs: (jobs || []).map((j) => glJobItem(j, ctx, targetDir, pipelineId)) };
}

export async function getPipelineJobLog(dir, ref, { maxChars = 20000 } = {}) {
  const targetDir = ref?.dir || dir;
  const { ctx, token } = await ctxOf(targetDir);
  const jobId = ref?.jobId || ref?.id;
  if (!jobId) throw new Error('Job ref must include jobId');
  let text;
  if (ctx.provider === 'github') {
    const res = await ghRaw(ctx.host, token, `/repos/${ctx.owner}/${ctx.repo}/actions/jobs/${jobId}/logs`, { accept: 'text/plain' });
    text = await res.text();
  } else {
    const res = await glRaw(ctx.host, token, `/projects/${enc(ctx.projectPath)}/jobs/${jobId}/trace`, { accept: 'text/plain' });
    text = await res.text();
  }
  const limit = Math.max(1000, Math.min(Number(maxChars) || 20000, 200000));
  return { provider: ctx.provider, jobId, truncated: text.length > limit, text: text.slice(-limit) };
}

export async function listPipelineArtifacts(dir, ref) {
  const targetDir = ref?.dir || dir;
  const { ctx, token } = await ctxOf(targetDir);
  if (ctx.provider === 'github') {
    const runId = ref?.runId || ref?.id;
    if (!runId) throw new Error('GitHub pipeline ref must include runId');
    const r = await gh(ctx.host, token, `/repos/${ctx.owner}/${ctx.repo}/actions/runs/${runId}/artifacts?per_page=100`);
    return { provider: 'github', artifacts: (r.artifacts || []).map((a) => ({
      id: a.id,
      name: a.name,
      size: a.size_in_bytes || 0,
      expired: !!a.expired,
      createdAt: a.created_at || '',
      expiresAt: a.expires_at || '',
      url: a.archive_download_url || '',
      ref: { provider: 'github', host: ctx.host, dir: targetDir, runId, artifactId: a.id, name: a.name },
    })) };
  }
  const jobs = await listPipelineJobs(targetDir, ref);
  return { provider: 'gitlab', artifacts: jobs.jobs.filter((j) => j.artifactsFile?.filename || (j.artifacts || []).length).map((j) => ({
    id: j.id,
    name: j.artifactsFile?.filename || `${j.name}-artifacts.zip`,
    size: j.artifactsFile?.size || 0,
    job: j.name,
    ref: { provider: 'gitlab', host: ctx.host, dir: targetDir, pipelineId: ref?.pipelineId || ref?.id, jobId: j.id, name: j.artifactsFile?.filename || `${j.name}-artifacts.zip` },
  })) };
}

export async function downloadPipelineArtifact(dir, ref, { outDir } = {}) {
  const targetDir = ref?.dir || dir;
  const { ctx, token } = await ctxOf(targetDir);
  if (ctx.provider === 'github') {
    const artifactId = ref?.artifactId || ref?.id;
    if (!artifactId) throw new Error('GitHub artifact ref must include artifactId');
    const name = ref?.name || `github-artifact-${artifactId}`;
    const res = await ghRaw(ctx.host, token, `/repos/${ctx.owner}/${ctx.repo}/actions/artifacts/${artifactId}/zip`);
    const file = artifactOutputPath(name, '.zip', outDir);
    const saved = await writeResponseFile(res, file);
    return { ok: true, provider: 'github', artifactId, ...saved };
  }
  const jobId = ref?.jobId || ref?.id;
  if (!jobId) throw new Error('GitLab artifact ref must include jobId');
  const name = ref?.name || `gitlab-job-${jobId}-artifacts`;
  const res = await glRaw(ctx.host, token, `/projects/${enc(ctx.projectPath)}/jobs/${jobId}/artifacts`);
  const file = artifactOutputPath(name, name.endsWith('.zip') ? '' : '.zip', outDir);
  const saved = await writeResponseFile(res, file);
  return { ok: true, provider: 'gitlab', jobId, ...saved };
}

// Open a PR/MR for the current branch (head) against base. Returns { ok, url, number|iid }.
export async function createPR(dir, { title, body, base, head } = {}) {
  const { ctx, token, branch } = await ctxOf(dir);
  const src = head || branch;
  if (!title) throw new Error('Title is required');
  if (!base) throw new Error('Base branch is required');
  if (src === base) throw new Error('Source and base branch are the same');
  log('createPR', ctx.provider, ctx.slug, src, '→', base);
  if (ctx.provider === 'github') {
    const pr = await gh(ctx.host, token, `/repos/${ctx.owner}/${ctx.repo}/pulls`,
      { method: 'POST', body: { title, body: body || '', head: src, base } });
    return { ok: true, url: pr.html_url, number: pr.number };
  }
  const mr = await gl(ctx.host, token, `/projects/${enc(ctx.projectPath)}/merge_requests`,
    { method: 'POST', body: { title, description: body || '', source_branch: src, target_branch: base } });
  return { ok: true, url: mr.web_url, iid: mr.iid };
}

// Edit an existing PR/MR. patch may set { title, body, base, state } where state is 'open'|'closed'
// (close/reopen — covers "delete" intent; GitHub PRs cannot be hard-deleted via the API). ref is the
// `meta.pr` object from getReview (carries provider/host/dir + number|iid).
export async function updatePR(dir, ref, patch = {}) {
  const targetDir = ref?.dir || dir;
  const { ctx, token } = await ctxOf(targetDir);
  log('updatePR', ctx.provider, JSON.stringify({ ref, patch: { ...patch, body: patch.body != null ? '…' : undefined } }));
  if (ctx.provider === 'github') {
    const body = {};
    if (patch.title != null) body.title = patch.title;
    if (patch.body != null) body.body = patch.body;
    if (patch.base != null) body.base = patch.base;
    if (patch.state != null) body.state = patch.state; // 'open' | 'closed'
    const pr = await gh(ctx.host, token, `/repos/${ctx.owner}/${ctx.repo}/pulls/${ref.number}`, { method: 'PATCH', body });
    return { ok: true, url: pr.html_url };
  }
  const body = {};
  if (patch.title != null) body.title = patch.title;
  if (patch.body != null) body.description = patch.body;
  if (patch.base != null) body.target_branch = patch.base;
  if (patch.state != null) body.state_event = patch.state === 'closed' ? 'close' : 'reopen';
  const mr = await gl(ctx.host, token, `/projects/${enc(ctx.projectPath)}/merge_requests/${ref.iid}`, { method: 'PUT', body });
  return { ok: true, url: mr.web_url };
}

// Host detection for the renderer's connect flow — distinct hosts across this project's repo(s)
// (a single repo, or every child microservice repo under a shared parent folder).
export async function reviewHost(dir) {
  const repos = discoverRepos(dir);
  const seen = new Map();
  for (const r of repos) {
    const ctx = parseRemote((await repoInfo(r.dir)).remote);
    if (ctx && ctx.provider && !seen.has(ctx.host)) {
      seen.set(ctx.host, { host: ctx.host, provider: ctx.provider, connected: !!getToken(ctx.host), login: getLogin(ctx.host) });
    }
  }
  return { hosts: [...seen.values()], repos: repos.length };
}
