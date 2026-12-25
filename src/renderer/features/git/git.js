// Git: branch + changes panel + commit/revert + git ops. Logic only; the list is the
// ChangesList island. Cross-feature calls (openFile/viewerFile/openDiffModal) use runtime
// ESM circular imports. initGit() wires the mount + chrome after the shell mounts.
import deck from '../../shared/ipc/deck.js';
import { mount } from 'svelte';
import { state, sessionState, activeProject } from '../../entities/session/session.js';
import { addBubble, addInfo } from '../chat/ledger.js';
import { chatHeader } from '../chat/model.svelte.js';
import { changesStore } from '../changes/model.svelte.js';
import { treeStore } from '../file-tree/model.svelte.js';
import { sidePanel } from '../side-panel/model.svelte.js';
import { switchSideTab } from '../side-panel/side-panel.js';
import { groupChanges } from '../../lib/changes-list.js';
import { showContextMenu, promptMenu } from '../../shared/ui/context-menu.svelte.js';
import { openFile, viewerFile } from '../viewer/viewer.js';
import { openDiffModal } from '../diff/diff.js';
import ChangesList from '../changes/ChangesList.svelte';
import { registerUiActions } from '../shell/ui-actions.js';

const $ = (id) => document.getElementById(id);

let gitChangedPaths = new Set(); // relative paths of changed files in the active project
let commitChecked = new Set();   // reference to the active session's Set (see selectProject)
let lastChangeEntries = [];      // current changes snapshot (for syncCommitAll on island clicks)

// selectProject swaps in the per-project commit selection Set.
export function setCommitChecked(s) { commitChecked = s; }

export async function refreshBranch(project) {
  if (!project) { chatHeader.branch = ''; return; }
  const branch = await deck.gitBranch(project.dir);
  if (state.activeId !== project.id) return;
  chatHeader.branch = branch ? `⎇ ${branch}` : '';
}

export async function refreshChanges(project) {
  if (!project) { sidePanel.tabsVisible = false; return; }
  const [entries, statList] = await Promise.all([
    deck.gitStatus(project.dir),
    deck.gitDiffStat(project.dir).catch(() => []),
  ]);
  if (state.activeId !== project.id) return;
  const statMap = new Map((statList || []).map((s) => [s.file, s]));

  if (entries === null) {
    // not a git repo: hide the tabs, show only the tree
    sidePanel.tabsVisible = false;
    if (sidePanel.tab === 'changes') switchSideTab('files');
    gitChangedPaths = new Set();
    treeStore.changed = [];
    changesStore.folders = [];
    changesStore.nested = false;
    return;
  }

  sidePanel.tabsVisible = true;
  gitChangedPaths = new Set(entries.map((e) => e.path));
  treeStore.changed = [...gitChangedPaths]; // git decoration of the tree (reactive)

  const present = new Set(entries.map((e) => e.path));
  [...commitChecked].forEach((p) => { if (!present.has(p)) commitChecked.delete(p); });

  const grouped = groupChanges(entries, statMap);
  lastChangeEntries = entries;
  changesStore.folders = grouped.folders;
  changesStore.nested = entries.some((e) => e.repo);
  changesStore.checked = [...commitChecked];

  sidePanel.changesCount = entries.length;
  sidePanel.commitCount = entries.length ? `${entries.length} changed` : '';
  sidePanel.addCount = grouped.totalAdd || 0;
  sidePanel.delCount = grouped.totalDel || 0;

  syncCommitAll(entries);
}

function onToggleChangeFile(path, checked) {
  if (checked) commitChecked.add(path); else commitChecked.delete(path);
  changesStore.checked = [...commitChecked];
  syncCommitAll(lastChangeEntries);
}
function onToggleChangeFolder(paths, checked) {
  if (checked) paths.forEach((p) => commitChecked.add(p)); else paths.forEach((p) => commitChecked.delete(p));
  changesStore.checked = [...commitChecked];
  syncCommitAll(lastChangeEntries);
}

export async function revertFile(project, relPath) {
  const ok = await promptMenu(null, [
    { label: `↶ Revert "${relPath.slice(relPath.lastIndexOf('/') + 1)}" to last commit`, value: 'yes' },
    { sep: true },
    { label: 'Cancel', value: null },
  ]);
  if (ok !== 'yes') return;
  const res = await deck.gitRevertFile(project.dir, relPath);
  if (res.error) { addBubble(state.activeId, 'error', `Revert failed: ${res.out}`); return; }
  commitChecked.delete(relPath);
  refreshChanges(activeProject());
  if (viewerFile && viewerFile.path === `${project.dir}/${relPath}`) openFile(viewerFile.path);
}

function syncCommitAll(entries) {
  const all = entries.length > 0 && entries.every((e) => commitChecked.has(e.path));
  changesStore.allChecked = all;
  changesStore.allIndeterminate = !all && entries.some((e) => commitChecked.has(e.path));
}

// Commit-head/area buttons are reactive in App.svelte (derived from changesStore.checked +
// commitMsg); these are their click handlers.
export async function onCommitAll(checked) {
  const project = activeProject();
  if (!project) return;
  const entries = await deck.gitStatus(project.dir);
  if (checked) entries.forEach((e) => commitChecked.add(e.path));
  else commitChecked.clear();
  refreshChanges(activeProject());
}

export function onCommitMsgInput(val) {
  changesStore.commitMsg = val;
  if (state.activeId) sessionState(state.activeId).commitMsg = val;
}

export async function onCommit() {
  const project = activeProject();
  const msg = changesStore.commitMsg.trim();
  const files = [...commitChecked];
  if (!project || !msg || !files.length) return;
  const res = await deck.gitCommitFiles(project.dir, msg, files);
  addBubble(state.activeId, res.error ? 'error' : 'info', (res.out || 'commit done').slice(0, 2000));
  if (!res.error) { onCommitMsgInput(''); commitChecked.clear(); }
  refreshChanges(activeProject());
  refreshBranch(activeProject());
}

export async function onRevertSelected(anchor) {
  const project = activeProject();
  const files = [...commitChecked];
  if (!project || !files.length) return;
  const ok = await promptMenu(anchor || null, [
    { label: `↶ Revert ${files.length} file${files.length === 1 ? '' : 's'} to last commit`, value: 'yes' },
    { sep: true },
    { label: 'Cancel', value: null },
  ]);
  if (ok !== 'yes') return;
  let failed = 0;
  for (const f of files) { const res = await deck.gitRevertFile(project.dir, f); if (res.error) failed++; }
  commitChecked.clear();
  refreshChanges(activeProject());
  if (failed) addBubble(state.activeId, 'error', `Revert: ${failed} file(s) failed`);
  if (viewerFile && files.some((f) => viewerFile.path === `${project.dir}/${f}`)) openFile(viewerFile.path);
}

export async function runGitUi(label, fn) {
  const project = activeProject();
  if (!project) return;
  changesStore.gitBusy = true;
  addInfo(state.activeId, `git ${label}…`);
  try {
    const res = await fn(project);
    if (res && res.out) {
      addBubble(state.activeId, res.error ? 'error' : 'info', res.out.slice(0, 4000));
    } else if (res && res.error) {
      addBubble(state.activeId, 'error', `git ${label} failed`);
    }
  } catch (err) {
    addBubble(state.activeId, 'error', `git ${label}: ${err.message}`);
  } finally {
    changesStore.gitBusy = false;
    refreshChanges(activeProject());
    refreshBranch(activeProject());
  }
}

async function openBranchMenu(e) {
  const project = activeProject();
  if (!project) return;
  const { branches, current } = await deck.gitBranches(project.dir);
  if (!branches.length) return;
  const items = branches.map((b) => ({
    label: b,
    icon: 'i-lucide-git-branch',
    active: b === current,
    meta: b === current ? 'current' : '',
    action: () => { if (b !== current) runGitUi(`checkout ${b}`, (p) => deck.gitCheckout(p.dir, b)); },
  }));
  const r = e.currentTarget.getBoundingClientRect();
  showContextMenu(r.left, r.bottom + 4, items);
}

// Wire the changes panel + git toolbar once at boot.
export function initGit() {
  mount(ChangesList, {
    target: $('changes-list-mount'),
    props: {
      onToggleFile: onToggleChangeFile,
      onToggleFolder: onToggleChangeFolder,
      onOpenDiff: (change) => { changesStore.selected = change.path; openDiffModal(activeProject(), change); },
      onContextMenu: (e, path) => {
        const project = activeProject();
        showContextMenu(e.clientX, e.clientY, [
          { label: 'Revert changes', icon: 'i-lucide-rotate-ccw', danger: true, action: () => revertFile(project, path) },
          { label: 'Open file', icon: 'i-lucide-file-text', action: () => openFile(`${project.dir}/${path}`) },
        ]);
      },
    },
  });

  registerUiActions({
    'git:refresh': () => refreshChanges(activeProject()),
    'git:pull': () => runGitUi('pull', (p) => deck.gitPull(p.dir)),
    'git:push': () => runGitUi('push', (p) => deck.gitPush(p.dir)),
    'git:branch': openBranchMenu,
  });
}
