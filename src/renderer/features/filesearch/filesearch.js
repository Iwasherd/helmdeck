// Search Everywhere: recent files, fuzzy file names, and debounced project text matches.
// The flattened results array is the keyboard navigation model; sections only control layout.
import { fsStore } from './model.svelte.js';
import { fuzzyScore } from '../../lib/fuzzy.js';

let cb = {
  loadFiles: async () => [],
  loadRecent: () => [],
  searchText: async () => [],
  onOpen: () => {},
};
let files = [];
let recent = [];
let textTimer = null;
let requestSequence = 0;

export function configureFileSearch(callbacks) { cb = { ...cb, ...callbacks }; }

function base(rel) { return String(rel || '').slice(String(rel || '').lastIndexOf('/') + 1); }

function fileResult(rel, source = 'files') {
  const name = base(rel);
  return { id: `${source}:${rel}`, type: 'file', source, rel, name, dir: rel.slice(0, rel.length - name.length) };
}

// Pure: rank files by fuzzy score. Basename matches win over matches found only in a directory.
export function rankFiles(list, query, limit = 50) {
  let matched;
  if (!query) {
    matched = list.slice(0, limit);
  } else {
    const q = query.toLowerCase();
    matched = list
      .map((f) => {
        const nameScore = fuzzyScore(q, base(f));
        const pathScore = fuzzyScore(q, f);
        return { f, s: Math.max(pathScore, nameScore < 0 ? -1 : nameScore + 40) };
      })
      .filter((x) => x.s >= 0)
      .sort((a, b) => b.s - a.s || a.f.length - b.f.length || a.f.localeCompare(b.f))
      .slice(0, limit)
      .map((x) => x.f);
  }
  return matched.map((rel) => fileResult(rel));
}

export function highlightParts(value, query) {
  const text = String(value || '');
  const needle = String(query || '').trim().toLowerCase();
  if (!needle) return [{ text, hit: false }];
  const lower = text.toLowerCase();
  const indices = [];
  let cursor = 0;
  for (const char of needle) {
    const index = lower.indexOf(char, cursor);
    if (index < 0) return [{ text, hit: false }];
    indices.push(index);
    cursor = index + 1;
  }
  const hitSet = new Set(indices);
  const parts = [];
  for (let i = 0; i < text.length; i += 1) {
    const hit = hitSet.has(i);
    const previous = parts[parts.length - 1];
    if (previous?.hit === hit) previous.text += text[i];
    else parts.push({ text: text[i], hit });
  }
  return parts;
}

function textResults(list) {
  return (list || []).slice(0, 80).map((result, index) => ({
    id: `text:${result.file}:${result.line}:${index}`,
    type: 'text', source: 'text', rel: result.file, name: base(result.file),
    dir: result.file.slice(0, result.file.length - base(result.file).length),
    line: result.line, snippet: (result.text || '').trim(),
  }));
}

export function buildSections({ scope, query, fileItems, textItems, recentItems }) {
  const sections = [];
  if (scope === 'all' && !query && recentItems.length) {
    sections.push({ id: 'recent', label: 'Recent files', icon: 'i-lucide-history', items: recentItems });
  }
  if (scope !== 'text' && fileItems.length) {
    sections.push({ id: 'files', label: query ? 'Files' : 'Project files', icon: 'i-lucide-files', items: fileItems });
  }
  if (scope !== 'files' && query.length >= 2 && textItems.length) {
    sections.push({ id: 'text', label: 'Text matches', icon: 'i-lucide-text-search', items: textItems });
  }
  return sections;
}

function publish(fileItems, textItems = []) {
  const recentSet = new Set(recent);
  const recentItems = recent.map((rel) => fileResult(rel, 'recent')).slice(0, 8);
  const visibleFiles = !fsStore.query && fsStore.scope === 'all'
    ? fileItems.filter((item) => !recentSet.has(item.rel))
    : fileItems;
  const sections = buildSections({
    scope: fsStore.scope,
    query: fsStore.query,
    fileItems: visibleFiles,
    textItems,
    recentItems,
  });
  fsStore.sections = sections;
  fsStore.results = sections.flatMap((section) => section.items);
  if (fsStore.selected >= fsStore.results.length) fsStore.selected = Math.max(0, fsStore.results.length - 1);
}

async function runSearch({ resetSelection = true } = {}) {
  const sequence = ++requestSequence;
  clearTimeout(textTimer);
  if (resetSelection) fsStore.selected = 0;
  fsStore.loading = false;

  const query = fsStore.query;
  const fileItems = fsStore.scope === 'text' ? [] : rankFiles(files, query, query ? 50 : 35);
  publish(fileItems);

  if (fsStore.scope === 'files' || query.length < 2) return;
  fsStore.loading = true;
  textTimer = setTimeout(async () => {
    try {
      const matches = textResults(await cb.searchText(query));
      if (sequence !== requestSequence) return;
      publish(fileItems, matches);
    } catch {
      if (sequence === requestSequence) publish(fileItems);
    } finally {
      if (sequence === requestSequence) fsStore.loading = false;
    }
  }, 180);
}

export async function openFileSearch(scope = 'all') {
  const openSequence = ++requestSequence;
  Object.assign(fsStore, {
    open: true,
    scope: ['all', 'files', 'text'].includes(scope) ? scope : 'all',
    query: '', sections: [], results: [], selected: 0, loading: true,
  });
  const [loadedFiles, loadedRecent] = await Promise.all([
    Promise.resolve(cb.loadFiles()).catch(() => []),
    Promise.resolve(cb.loadRecent()).catch(() => []),
  ]);
  if (!fsStore.open || openSequence !== requestSequence) return;
  files = loadedFiles || [];
  recent = (loadedRecent || []).filter((path, index, list) => path && list.indexOf(path) === index);
  await runSearch();
}

export function closeFileSearch() {
  fsStore.open = false;
  fsStore.loading = false;
  requestSequence += 1;
  clearTimeout(textTimer);
}

export function setScope(scope) {
  if (!['all', 'files', 'text'].includes(scope)) return;
  fsStore.scope = scope;
  runSearch();
}

// Compatibility for older callers while the UI now calls the control a scope.
export const setMode = setScope;

export function onQuery(value) {
  fsStore.query = String(value || '').trim();
  runSearch();
}

export function move(delta) {
  const n = fsStore.results.length;
  if (!n) return;
  fsStore.selected = (fsStore.selected + delta + n) % n;
}

export function selectResult(result) {
  const index = fsStore.results.indexOf(result);
  if (index >= 0) fsStore.selected = index;
}

export function openResult(result) {
  closeFileSearch();
  cb.onOpen(result.rel, result.line);
}

export function openSelected() {
  const result = fsStore.results[fsStore.selected];
  if (result) openResult(result);
}
