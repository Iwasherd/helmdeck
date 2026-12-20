// File tree (recursive FileTree island; renderTreeRoot fills the store). Logic only:
// read dirs via the gateway, project them into treeStore, persist expansion in the
// session, and the node context menu (pin/exclude). togglePin (context pins) and
// refreshProjects (project list) are app-orchestration hooks injected via initFileTree.
import { mount } from 'svelte';
import deck from '../../shared/ipc/deck.js';
import { state, sessionState, activeProject } from '../../entities/session/session.js';
import { isExcluded } from '../../entities/project/project.js';
import { sidePanel } from '../side-panel/model.svelte.js';
import { treeStore } from './model.svelte.js';
import { showContextMenu } from '../../shared/ui/context-menu.svelte.js';
import { promptText, confirmModal, alertModal } from '../../shared/ui/prompt.svelte.js';
import { openFile } from '../viewer/viewer.js';
import FileTree from './FileTree.svelte';
import { registerUiActions } from '../shell/ui-actions.js';

const $ = (id) => document.getElementById(id);

let hooks = { togglePin: () => {}, refreshProjects: async () => {} };

function parentPath(absPath) {
  const idx = String(absPath || '').replace(/\/+$/, '').lastIndexOf('/');
  return idx > 0 ? absPath.slice(0, idx) : '/';
}

function joinPath(base, child) {
  return `${String(base || '').replace(/\/+$/, '')}/${child}`;
}

function relPath(project, absPath) {
  return absPath.startsWith(project.dir) ? absPath.slice(project.dir.length + 1) : absPath;
}

export function normalizeTreeEntryName(value, { allowPath = true } = {}) {
  const name = String(value || '').trim();
  if (!name || name === '.' || name === '..' || name.includes('\0')) return '';
  if (name.startsWith('/') || name.startsWith('\\')) return '';
  if (!allowPath && /[/\\]/.test(name)) return '';
  const parts = name.split('/');
  if (parts.some((part) => !part || part === '.' || part === '..' || part.includes('\\'))) return '';
  return name;
}

async function showFsError(result) {
  if (result?.error) {
    await alertModal(result.error, 'File operation failed');
    return false;
  }
  return true;
}

function expandFolder(project, absPath) {
  if (!absPath || absPath === project.dir) return;
  const rel = relPath(project, absPath);
  treeStore.expanded[rel] = true;
  sessionState(project.id).treeExpanded.add(rel);
}

async function refreshFolder(project, absPath) {
  if (absPath && absPath !== project.dir) {
    expandFolder(project, absPath);
    await loadTreeDir(absPath, { force: true });
  }
  await refreshTree();
}

async function createTreeEntry(baseDir, isDir) {
  const project = activeProject();
  if (!project) return;
  const name = normalizeTreeEntryName(await promptText(isDir ? 'New folder' : 'New file', {
    desc: baseDir === project.dir ? 'Create in project root' : `Create in ${relPath(project, baseDir)}`,
    placeholder: isDir ? 'folder-name' : 'file-name.ext',
  }));
  if (!name) return;
  const target = joinPath(baseDir, name);
  const result = isDir ? await deck.createDir(project.dir, target) : await deck.createFile(project.dir, target);
  if (!(await showFsError(result))) return;
  await refreshFolder(project, baseDir);
  if (isDir) expandFolder(project, result.path || target);
  else openFile(result.path || target);
}

async function renameTreeEntry(entry) {
  const project = activeProject();
  if (!project) return;
  const name = normalizeTreeEntryName(await promptText(entry.isDir ? 'Rename folder' : 'Rename file', {
    desc: relPath(project, entry.path),
    value: entry.name,
    placeholder: entry.name,
  }), { allowPath: false });
  if (!name || name === entry.name) return;
  const fromRel = relPath(project, entry.path);
  const target = joinPath(parentPath(entry.path), name);
  const result = await deck.renamePath(project.dir, entry.path, target);
  if (!(await showFsError(result))) return;
  const parent = parentPath(target);
  if (entry.isDir && treeStore.expanded[fromRel]) {
    delete treeStore.expanded[fromRel];
    sessionState(project.id).treeExpanded.delete(fromRel);
    expandFolder(project, result.path || target);
  }
  if (treeStore.selected === entry.path) treeStore.selected = result.path || target;
  await refreshFolder(project, parent);
  if (!entry.isDir) openFile(result.path || target);
}

async function deleteTreeEntry(entry) {
  const project = activeProject();
  if (!project) return;
  const ok = await confirmModal(`Delete ${entry.isDir ? 'folder' : 'file'} "${entry.name}"?`, {
    title: entry.isDir ? 'Delete folder' : 'Delete file',
    okLabel: 'Delete',
  });
  if (!ok) return;
  const parent = parentPath(entry.path);
  const result = await deck.deletePath(project.dir, entry.path);
  if (!(await showFsError(result))) return;
  if (treeStore.selected === entry.path || treeStore.selected.startsWith(entry.path + '/')) treeStore.selected = '';
  const rel = relPath(project, entry.path);
  delete treeStore.expanded[rel];
  sessionState(project.id).treeExpanded.delete(rel);
  await refreshFolder(project, parent);
}

export async function renderTreeRoot(project) {
  const projectId = project.id;
  sidePanel.treeVisible = true; // tree loaded; visibility is also gated by the active tab
  treeStore.name = project.name;
  treeStore.rootPath = project.dir;
  treeStore.error = '';
  treeStore.cache = {};
  treeStore.selected = '';
  // restore expansion from the session
  const s = sessionState(project.id);
  const exp = {};
  for (const rel of s.treeExpanded) exp[rel] = true;
  treeStore.expanded = exp;
  try {
    const root = (await deck.readDir(project.dir)).filter((e) => !isExcluded(project, e.path));
    if (state.activeId !== projectId) return;
    treeStore.root = root;
  } catch (err) {
    if (state.activeId !== projectId) return;
    treeStore.root = [];
    treeStore.error = err.message;
  }
}

// Folders with an in-flight read (lazy or forced) — guards against duplicate/raced reads.
const loadingDirs = new Set();

// Load (or re-scan) a folder's children into treeStore.cache.
// Lazy (default): read once, skip if already loaded. force: re-read from disk even if cached,
// keeping the old children visible until the fresh listing arrives (no flicker).
async function loadTreeDir(path, { force = false } = {}) {
  if (loadingDirs.has(path)) return;                          // a read is already in flight
  if (!force && treeStore.cache[path] !== undefined) return;  // already loaded (lazy path)
  loadingDirs.add(path);
  if (treeStore.cache[path] === undefined) treeStore.cache[path] = null; // first load → "loading" sentinel
  const project = activeProject();
  try {
    treeStore.cache[path] = (await deck.readDir(path)).filter((e) => !isExcluded(project, e.path));
  } catch (err) {
    treeStore.cache[path] = { error: err.message };
  } finally {
    loadingDirs.delete(path);
  }
}

// Persist expansion to the session, and re-scan the folder on open so newly-created files
// (e.g. produced by a test run or the agent) show up without a restart.
function onTreeToggle(rel, expanded, path) {
  if (!state.activeId) return;
  const s = sessionState(state.activeId);
  if (expanded) {
    s.treeExpanded.add(rel);
    if (path) loadTreeDir(path, { force: true });
  } else {
    s.treeExpanded.delete(rel);
  }
}

// Re-scan the visible tree against disk: the root plus every currently-expanded folder.
// Wired to window focus so the tree reflects changes made while Helmdeck was in the background.
export async function refreshTree() {
  const project = activeProject();
  if (!project || !sidePanel.treeVisible || state.activeId !== project.id) return;
  const projectId = project.id;
  try {
    const root = (await deck.readDir(project.dir)).filter((e) => !isExcluded(project, e.path));
    if (state.activeId !== projectId) return;
    treeStore.root = root;
    treeStore.error = '';
  } catch (err) {
    if (state.activeId !== projectId) return;
    treeStore.error = err.message;
  }
  const root = treeStore.rootPath;
  for (const path of Object.keys(treeStore.cache)) {
    if (!Array.isArray(treeStore.cache[path])) continue; // skip loading/errored entries
    const rel = path.slice(root.length + 1);
    if (treeStore.expanded[rel]) await loadTreeDir(path, { force: true });
  }
}

// Tree node context menu (create / rename / delete / pin / exclude).
function treeContextMenu(e, entry) {
  const project = activeProject();
  if (!project) return;
  const baseDir = entry.isDir ? entry.path : parentPath(entry.path);
  const items = [];
  items.push(
    {
      label: 'New file',
      icon: 'i-lucide-file-plus',
      meta: entry.isDir ? entry.name : '',
      action: () => createTreeEntry(baseDir, false),
    },
    {
      label: 'New folder',
      icon: 'i-lucide-folder-plus',
      meta: entry.isDir ? entry.name : '',
      action: () => createTreeEntry(baseDir, true),
    },
    { sep: true },
  );
  if (!entry.isDir) {
    items.push({
      label: 'Open',
      icon: 'i-lucide-file-code',
      meta: entry.name,
      action: () => openFile(entry.path),
    });
    const rel = relPath(project, entry.path);
    const pinned = (project.pinnedContext || []).includes(rel);
    items.push({
      label: pinned ? 'Unpin from context' : 'Pin to context',
      icon: pinned ? 'i-lucide-pin-off' : 'i-lucide-pin',
      meta: entry.name,
      action: () => hooks.togglePin(rel),
    });
    items.push({ sep: true });
  }
  items.push(
    {
      label: 'Rename',
      icon: 'i-lucide-pencil',
      meta: entry.name,
      action: () => renameTreeEntry(entry),
    },
    {
      label: 'Delete',
      icon: 'i-lucide-trash-2',
      danger: true,
      meta: entry.name,
      action: () => deleteTreeEntry(entry),
    },
    { sep: true },
    {
      label: 'Exclude',
      icon: 'i-lucide-file-x-2',
      meta: entry.name,
      action: () => excludeFromTree(project, entry.path),
    },
  );
  showContextMenu(e.clientX, e.clientY, items);
}

function excludeFromTree(project, absPath) {
  const rel = absPath.slice(project.dir.length + 1);
  const excludes = [...(project.excludes || []), rel];
  deck.updateProject(project.id, { excludes }).then(async () => {
    await hooks.refreshProjects();
    if (state.activeId === project.id) renderTreeRoot(activeProject());
  });
}

// Mount the FileTree island + wire the app-orchestration hooks. Call after the shell mounts.
export function initFileTree(injected) {
  if (injected) hooks = injected;
  mount(FileTree, {
    target: $('file-tree-mount'),
    props: {
      onOpenFile: (path) => openFile(path),
      onContextMenu: (e, entry) => treeContextMenu(e, entry),
      loadDir: (path) => loadTreeDir(path),
      onToggleDir: (rel, expanded, path) => onTreeToggle(rel, expanded, path),
    },
  });

  registerUiActions({
    'file-tree:new-file': () => {
      const project = activeProject();
      if (project) createTreeEntry(project.dir, false);
    },
    'file-tree:new-folder': () => {
      const project = activeProject();
      if (project) createTreeEntry(project.dir, true);
    },
  });

  // Keep the tree fresh: re-scan when Helmdeck regains OS focus (debounced to coalesce bursts).
  let focusTimer = null;
  window.addEventListener('focus', () => {
    clearTimeout(focusTimer);
    focusTimer = setTimeout(() => { refreshTree(); }, 200);
  });
}
