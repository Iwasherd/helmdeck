// "Attach files" browser logic: directory navigation (gateway) + file classification
// + recent-folder history for quick navigation + in-folder search filter.
import deck from '../../shared/ipc/deck.js';
import { attachStore } from './model.svelte.js';
import { fileIconForKind, fileTypeForPath } from '../../../shared/file-types.js';

const ATTACH_DIR_KEY = 'deck.attachDir';
const ATTACH_RECENT_KEY = 'deck.attachRecent';
const RECENT_CAP = 6;

// Pure: is this an attachable media file?
export function isMediaFile(name) { return ['image', 'pdf', 'audio', 'video'].includes(fileTypeForPath(name).kind); }

// The chooser already receives directories separately; every regular file can be attached.
export function isAttachableFile(name) { return !!String(name || '').trim(); }

// Pure: icon class for a non-dir entry.
export function fileIcon(name) { return fileIconForKind(fileTypeForPath(name).kind); }

// Read the persisted recent-folder list (most-recent first).
function loadRecent() {
  try { const v = JSON.parse(localStorage.getItem(ATTACH_RECENT_KEY) || '[]'); return Array.isArray(v) ? v : []; }
  catch { return []; }
}

// Record a visited folder at the front of the recent list (deduped, capped), persist + reflect in store.
function pushRecent(dir) {
  if (!dir) return;
  const next = [dir, ...loadRecent().filter((d) => d !== dir)].slice(0, RECENT_CAP);
  try { localStorage.setItem(ATTACH_RECENT_KEY, JSON.stringify(next)); } catch { /* ignore quota */ }
  attachStore.recent = next;
}

export async function openAttach(fallbackDir) {
  const start = localStorage.getItem(ATTACH_DIR_KEY) || fallbackDir || '/';
  Object.assign(attachStore, { open: true, current: start, entries: [], selected: [], query: '', recent: loadRecent() });
  await navigate(start);
}

export async function navigate(dir) {
  attachStore.current = dir;
  attachStore.query = ''; // reset the in-folder filter on every hop
  localStorage.setItem(ATTACH_DIR_KEY, dir); // remember the last folder
  pushRecent(dir); // remember several folders for quick navigation
  let entries = [];
  try { entries = await deck.readDir(dir); } catch { entries = []; }
  attachStore.entries = entries;
}

// Update the in-folder search filter.
export function onAttachQuery(q) { attachStore.query = q; }

// Toggle a file in/out of the selection.
export function toggleSelect(path) {
  const i = attachStore.selected.indexOf(path);
  if (i >= 0) attachStore.selected.splice(i, 1);
  else attachStore.selected.push(path);
}

export function closeAttach() { attachStore.open = false; }
