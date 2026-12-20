// Branch picker logic: load branches (gateway), expose a Promise that resolves to
// {name, base} or null. base: undefined → local branch (checkout); 'origin/x' → tracking branch.
import deck from '../../shared/ipc/deck.js';
import { branchPickerStore as st } from './model.svelte.js';

// Pure: relative time from unix seconds.
export function relTime(tsSec) {
  if (!tsSec) return '';
  const d = Date.now() / 1000 - tsSec;
  if (d < 60) return 'just now';
  if (d < 3600) return `${Math.floor(d / 60)}m ago`;
  if (d < 86400) return `${Math.floor(d / 3600)}h ago`;
  if (d < 2592000) return `${Math.floor(d / 86400)}d ago`;
  return `${Math.floor(d / 2592000)}mo ago`;
}

// Pure: branches matching a query across local+remote, tagged with `remote`. Empty query → [].
export function filterBranches(local, remote, q) {
  const query = (q || '').trim().toLowerCase();
  if (!query) return [];
  return [
    ...local.map((b) => ({ b, remote: false })),
    ...remote.map((b) => ({ b, remote: true })),
  ].filter(({ b }) => b.name.toLowerCase().includes(query)).slice(0, 50);
}

let resolver = null;

// My recent (4) local branches + Local/Origin tabs (top 5 by commit date) + search across all.
export async function pickExistingBranch(project, current, taken) {
  const info = await deck.branchInfo(project.dir).catch(() => ({ local: [], remote: [], user: {} }));
  const myEmail = (info.user?.email || '').toLowerCase();
  const local = (info.local || []).filter((b) => b.name !== current);
  const remote = info.remote || [];
  const recent = myEmail ? local.filter((b) => (b.email || '').toLowerCase() === myEmail).slice(0, 4) : [];
  return new Promise((resolve) => {
    resolver = resolve;
    Object.assign(st, { open: true, local, remote, recent, taken: [...taken], query: '', tab: 'local' });
  });
}

export function resolvePick(val) {
  st.open = false;
  const r = resolver;
  resolver = null;
  if (r) r(val);
}
