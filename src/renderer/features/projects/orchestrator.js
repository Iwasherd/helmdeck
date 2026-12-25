// Project orchestration: the project list (load/select/rename/group/remove), worktree
// creation, and selectProject — the cross-feature switch that wires the whole shell to
// the chosen project (chat, gauge, tree, git, viewer, tasks, agent, session start).
import { mount } from 'svelte';
import deck from '../../shared/ipc/deck.js';
import { state, sessionState, activeProject } from '../../entities/session/session.js';
import { showContextMenu, promptMenu } from '../../shared/ui/context-menu.svelte.js';
import { promptText, alertModal } from '../../shared/ui/prompt.svelte.js';
import { openExcludes } from '../excludes/excludes.js';
import { pickExistingBranch } from '../branch-picker/branch-picker.js';
import { chatHeader } from '../chat/model.svelte.js';
import { renderMessageWindow, addInfo, persistChatRecords } from '../chat/ledger.js';
import { snapshotRecords } from '../chat/model.svelte.js';
import { renderContextGauge, syncThinking } from '../chat/thinking.js';
import { sidePanel } from '../side-panel/model.svelte.js';
import { switchSideTab } from '../side-panel/side-panel.js';
import { changesStore } from '../changes/model.svelte.js';
import { projectsStore } from './model.svelte.js';
import { renderProjects } from './projects.js';
import { closeProjectTickets } from '../project-tickets/project-tickets.js';
import { renderTasks } from '../tasks/tasks.js';
import { contextWindowFor } from '../../lib/context.js';
import { setCommitChecked, refreshBranch, refreshChanges } from '../git/git.js';
import { saveViewerState, restoreViewer, closeViewer } from '../viewer/viewer.js';
import { clearPastedChunks, dispatchNextQueued, queueProjectRequest, send, setComposerText, syncRequestQueue } from '../composer/composer.js';
import { composerStore } from '../composer/model.svelte.js';
import { renderTreeRoot } from '../file-tree/file-tree.js';
import { resetFileIndex } from '../file-index/file-index.js';
import { renderHistory } from '../session-events/session-events.js';
import { activeAgentBody, agentById, updateAgentChip } from '../agents/agents.js';
import { showProjectTerminalIfOpen } from '../terminal/terminal.js';
import { renderEngineChip } from '../engine/engine.js';
import { engineLabel, projectEngine } from '../../lib/engines.js';
import { syncComposerLock } from '../composer/lock.js';
import ProjectList from './ProjectList.svelte';
import { buildProvisionPrompt } from './worktree.js';
import { createLatestEffectQueue } from '../../shared/runtime/effects.js';
import { beginRendererSpan, monitorEvent } from '../../shared/runtime/monitor.js';
import { openProjectTickets } from '../project-tickets/project-tickets.js';
import { openMergeRequests } from '../merge-requests/merge-requests.js';
import { ticketBranchName } from '../../../shared/task-metadata.js';
import { switchTopicsProject } from '../topics/topics.svelte.js';
import { switchBoardProject } from '../task-board/task-board.svelte.js';

const $ = (id) => document.getElementById(id);
const projectEffects = createLatestEffectQueue('project-switch');

function deferProjectWork(seq, projectId, label, delay, fn) {
  return projectEffects.schedule(seq, delay, async () => {
    if (!isCurrentSelection(seq, projectId)) return;
    const span = beginRendererSpan(`project:${label}`, { projectId, seq });
    try {
      await fn();
      span.end({ current: isCurrentSelection(seq, projectId) });
    } catch (err) {
      span.fail(err, { current: isCurrentSelection(seq, projectId) });
      throw err;
    }
  }, label);
}

function isCurrentSelection(seq, projectId) {
  return projectEffects.isCurrent(seq) && state.activeId === projectId;
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForProjectSession(projectId, timeoutMs = 10000) {
  const started = Date.now();
  while (state.activeId === projectId && !sessionState(projectId).running && Date.now() - started < timeoutMs) {
    await delay(100);
  }
  return state.activeId === projectId && sessionState(projectId).running;
}

// Start a project's session without switching to it. The persisted ledger is seeded first so
// a dispatched task lands after the existing chat history.
const backgroundStarts = new Map();
function startSessionInBackground(projectId) {
  if (sessionState(projectId).running) return Promise.resolve();
  if (!backgroundStarts.has(projectId)) {
    const start = (async () => {
      const project = state.projects.find((item) => item.id === projectId);
      if (!project) return;
      if (!Array.isArray(project.chatRecords)) Object.assign(project, (await deck.getProject(projectId)) || {});
      const s = sessionState(projectId);
      if (!s.historyLoaded && !s.records.length && project.chatRecords?.length) {
        s.records = project.chatRecords;
        s.historyLoaded = true;
      }
      if (s.running) return;
      const { resumed } = await deck.startSession(projectId, { resume: true, systemPrompt: activeAgentBody(project) });
      s.running = true;
      addInfo(projectId, `${engineLabel(projectEngine(project))} session ${resumed ? 'resumed' : 'started'} by the MR monitor`);
      renderProjects();
    })().finally(() => backgroundStarts.delete(projectId));
    backgroundStarts.set(projectId, start);
  }
  return backgroundStarts.get(projectId);
}

// MR-monitor task (failed CI, new review comments, target conflict) for the chat that owns the
// checkout. The active project is started by selectProject; any other one starts in the
// background. If the start fails the task stays queued until the project is opened.
export async function dispatchMonitorTask({ projectId, dispatchId, label, prompt } = {}) {
  const report = (status, detail = '') => { if (dispatchId) deck.reportMonitorDispatch?.(dispatchId, status, detail); };
  if (!prompt || !state.projects.some((item) => item.id === projectId)) {
    report('failed', 'Checkout is no longer open in Helmdeck');
    return;
  }
  if (projectId !== state.activeId && !sessionState(projectId).running) {
    report('starting');
    try { await startSessionInBackground(projectId); }
    catch (error) {
      console.warn('[monitor] background session start failed:', error?.message || error);
      report('start-failed', error?.message || String(error));
    }
  }
  queueProjectRequest(projectId, prompt, { label, onStatus: report });
  report('queued');
}

export async function refreshProjects() {
  const { projects, lastOpenedId } = await deck.listProjects();
  const previous = new Map(state.projects.map((p) => [p.id, p]));
  state.projects = projects.map((project) => {
    const cached = previous.get(project.id);
    if (!cached) return project;
    return {
      ...cached,
      ...project,
      ...(Array.isArray(cached.chatRecords) ? { chatRecords: cached.chatRecords } : {}),
    };
  });
  renderProjects();
  return lastOpenedId;
}

// Auto-link worktrees to their main checkout (for already-existing projects). Runs once:
// if a project has no parentId but its git main checkout matches another project's dir,
// make that project the parent.
let autoLinkDone = false;
export async function autoLinkWorktrees() {
  if (autoLinkDone) return;
  autoLinkDone = true;
  let changed = false;
  for (const p of state.projects) {
    if (p.parentId) continue;
    const mainDir = await deck.mainCheckout(p.dir);
    if (!mainDir || mainDir === p.dir) continue; // not a worktree
    const parent = state.projects.find((q) => q.id !== p.id && q.dir === mainDir);
    if (parent) {
      await deck.updateProject(p.id, { parentId: parent.id });
      changed = true;
    }
  }
  if (changed) await refreshProjects();
}

function projectAnchor(id) { return $('project-list').querySelector(`[data-pid="${id}"]`); }

// Project context menu (invoked from the ProjectList island).
function projectContextMenu(e, id) {
  const p = state.projects.find((x) => x.id === id);
  if (!p) return;
  const items = [
    { label: 'My tickets…', icon: 'i-lucide-list-todo', action: () => openProjectTickets(p.id) },
    { label: 'Merge requests…', icon: 'i-lucide-git-pull-request', action: () => openMergeRequests(p.id) },
    { label: 'Create worktree…', icon: 'i-lucide-git-branch-plus', meta: p.worktreesDir ? 'ready' : 'choose folder', action: () => createWorktreeFlow(p.id) },
    { label: 'Rename', icon: 'i-lucide-pencil', action: () => startRenameProject(p.id) },
    {
      label: p.pinned ? 'Unpin' : 'Pin',
      icon: p.pinned ? 'i-lucide-pin-off' : 'i-lucide-pin',
      action: async () => { await deck.updateProject(p.id, { pinned: !p.pinned }); refreshProjects(); },
    },
    { label: 'Exclusions…', icon: 'i-lucide-file-x-2', meta: (p.excludes || []).length ? String((p.excludes || []).length) : '', action: () => openExcludes(p.id, p.excludes) },
    { label: 'Group under…', icon: 'i-lucide-folder-symlink', meta: p.parentId ? 'linked' : '', action: () => groupUnderFlow(p.id) },
    { sep: true },
  ];
  // Worktree projects (linked to a parent) get a hard delete that tears down provisioned env + files.
  if (p.parentId) items.push({ label: 'Delete worktree', icon: 'i-lucide-trash-2', meta: 'files', danger: true, action: () => deleteWorktreeFlow(p.id) });
  items.push({ label: 'Remove from list', icon: 'i-lucide-list-x', meta: p.parentId ? 'keeps files' : '', danger: true, action: () => removeProjectFromList(p.id) });
  showContextMenu(e.clientX, e.clientY, items);
}

// Inline rename: the mode is toggled via the store, the input is rendered by the island.
function startRenameProject(projectId) {
  if (state.projects.some((p) => p.id === projectId)) projectsStore.renamingId = projectId;
}
// Commit from the island. Idempotent: Escape then blur must not fire twice.
async function commitRenameProject(id, val, save) {
  if (projectsStore.renamingId !== id) return;
  projectsStore.renamingId = null;
  const proj = state.projects.find((p) => p.id === id);
  const name = (val || '').trim();
  if (save && name && proj && name !== proj.name) {
    await deck.updateProject(id, { name });
  }
  await refreshProjects();
}

// Manually link a project as a worktree under another (or ungroup).
async function groupUnderFlow(projectId) {
  const others = state.projects.filter((p) => p.id !== projectId && p.parentId !== projectId);
  const opts = others.map((p) => ({ label: p.name, icon: 'i-lucide-folder-tree', meta: p.parentId ? 'worktree' : '', value: p.id }));
  opts.push({ sep: true });
  opts.push({ label: 'Top level', icon: 'i-lucide-arrow-up-from-line', meta: 'ungroup', value: '__none__' });
  const choice = await promptMenu(projectAnchor(projectId), opts);
  if (choice == null) return;
  await deck.updateProject(projectId, { parentId: choice === '__none__' ? null : choice });
  await refreshProjects();
}

// Tear down a project's in-memory session/UI state. Leaves the store + disk untouched.
function unlistProject(id) {
  state.sessions.delete(id);
  if (state.activeId === id) {
    state.activeId = null;
    chatHeader.active = false;
    sidePanel.treeVisible = false;
    sidePanel.tabsVisible = false;
    closeViewer();
  }
}

async function removeProjectFromList(id) {
  await deck.removeProject(id);
  unlistProject(id);
  refreshProjects();
}

// Delete a worktree: confirm → teardown provisioned env → stop session → git worktree remove → unlist.
// Keeps the branch ref. Only offered for worktree projects (parentId set).
async function deleteWorktreeFlow(id) {
  const project = state.projects.find((p) => p.id === id);
  if (!project) return;
  const choice = await promptMenu(projectAnchor(id), [
    { label: 'Delete worktree & files', icon: 'i-lucide-trash-2', danger: true, value: 'delete' },
    { label: 'Cancel', icon: 'i-lucide-x', value: null },
  ]);
  if (choice !== 'delete') return;

  addInfo(id, `Removing worktree "${project.name}"…`);
  // 1) tear down provisioned resources first (manifest + dir still present).
  if (project.worktree) {
    try {
      const res = await deck.teardownWorktree(project.worktree, project.dir);
      if (res?.done?.length) addInfo(id, `Teardown: ${res.done.join(', ')}`);
    } catch (err) { addInfo(id, `Teardown error: ${err?.message || err}`); }
  }
  // 2) stop the agent session so it releases the working directory.
  try { await deck.stopSession(id); } catch { /* ignore */ }
  // 3) git worktree remove (deletes the dir). Confirm force on a dirty/locked tree.
  let res = await deck.removeWorktree(project.dir, { force: false });
  if (res?.needsForce) {
    const force = await promptMenu(projectAnchor(id), [
      { label: 'Discard changes & delete', icon: 'i-lucide-triangle-alert', danger: true, value: true },
      { label: 'Cancel', icon: 'i-lucide-x', value: null },
    ]);
    if (!force) { addInfo(id, 'Delete cancelled — worktree has uncommitted changes.'); return; }
    res = await deck.removeWorktree(project.dir, { force: true });
  }
  if (res?.error) { alertModal(`Worktree remove failed:\n${res.error}`); return; }
  // 4) drop from the list.
  await deck.removeProject(id);
  unlistProject(id);
  refreshProjects();
}

export async function selectProject(projectId) {
  if (state.activeId === projectId) return;
  const seq = projectEffects.restart();
  monitorEvent('project:queue-restart', { projectId, from: state.activeId, seq });
  const selectSpan = beginRendererSpan('project:select', { projectId, from: state.activeId, seq });
  // save the outgoing project's state: input draft + open files + ledger snapshot
  // (chatStore is the active project's proxy; on leave we freeze it into s.records)
  if (state.activeId) {
    sessionState(state.activeId).draft = composerStore.text;
    sessionState(state.activeId).records = snapshotRecords();
    persistChatRecords(state.activeId);
    saveViewerState(state.activeId);
  }
  state.activeId = projectId;
  switchTopicsProject(projectId);
  switchBoardProject(projectId);
  deck.setLastOpened(projectId);
  const project = activeProject();
  if (project && !Array.isArray(project.chatRecords)) {
    const fullProject = await deck.getProject(projectId);
    if (!isCurrentSelection(seq, projectId)) {
      selectSpan.end({ cancelled: true, stage: 'getProject' });
      return;
    }
    if (fullProject) Object.assign(project, fullProject);
  }
  const s = sessionState(projectId);
  const engine = projectEngine(project);
  const storedRecords = Array.isArray(project.chatRecords) ? project.chatRecords : [];
  if (!s.historyLoaded && !s.records.length && storedRecords.length) {
    s.records = project.chatRecords;
    s.historyLoaded = true;
  }
  // restore the new project's draft (each has its own)
  setComposerText(s.draft || '');
  clearPastedChunks(); // don't carry pastes across projects
  syncRequestQueue(projectId);

  chatHeader.active = true;
  chatHeader.title = project.name;
  chatHeader.status = project.dir;
  s.engine = engine;
  renderEngineChip(project);
  updateAgentChip();
  syncComposerLock(); // reflect this project's transfer/compaction lock in the composer

  // this project's message ledger (only the last window — the rest loads on scroll)
  renderMessageWindow(s);

  renderTasks(s); // this project's background tasks
  // we know the context window ahead of time from the saved model — avoids a "99%"
  // flash at startup before init arrives with the real model
  if (project.lastModel) { s.model = s.model || project.lastModel; s.ctxWindow = contextWindowFor(project.lastModel); }
  renderContextGauge(s); // this project's context gauge
  syncThinking(); // this project's "agent working" indicator
  // branch, file tree and git changes — restore this project's left panel
  setCommitChecked(s.commitChecked); // reference to the per-project selection
  changesStore.commitMsg = s.commitMsg || '';
  switchSideTab(s.sideTab || 'files');
  sidePanel.treeVisible = true;
  sidePanel.tabsVisible = false;
  changesStore.folders = [];
  changesStore.checked = [];

  deferProjectWork(seq, projectId, 'refreshBranch', 50, () => refreshBranch(project));
  deferProjectWork(seq, projectId, 'renderTreeRoot', 150, () => renderTreeRoot(project));
  deferProjectWork(seq, projectId, 'refreshChanges', 450, () => refreshChanges(project));
  deferProjectWork(seq, projectId, 'restoreViewer', 700, () => {
    restoreViewer(s, project); // reopen this project's previously-open files
    resetFileIndex(); // drop the file-search cache on project switch
  });

  if (!s.running) {
    deferProjectWork(seq, projectId, 'startSession', 1000, async () => {
      // Previous session history — before start, so the ledger is in the right order.
      // Helmdeck's bounded chatRecords are the primary history source. Codex can still fall
      // back to its bounded JSONL tail when no Helmdeck ledger has been persisted yet.
      if (!s.historyLoaded && engine === 'codex' && project.lastCodexThreadId) {
        s.historyLoaded = true;
        try {
          const history = await deck.sessionHistory(projectId);
          if (!isCurrentSelection(seq, projectId)) return;
          if (history?.length) renderHistory(projectId, history);
          else if (!s.records.length && storedRecords.length) {
            s.records = storedRecords;
            renderMessageWindow(s);
          }
        } catch {
          if (!isCurrentSelection(seq, projectId)) return;
          if (!s.records.length && storedRecords.length) {
            s.records = storedRecords;
            renderMessageWindow(s);
          }
        }
      } else if (!s.historyLoaded && engine !== 'claude' && storedRecords.length) {
        s.records = storedRecords;
        s.historyLoaded = true;
        renderMessageWindow(s);
      } else if (!s.historyLoaded && engine === 'claude' && project.lastSessionId) {
        s.historyLoaded = true;
        try {
          const history = await deck.sessionHistory(projectId);
          if (!isCurrentSelection(seq, projectId)) return;
          renderHistory(projectId, history);
        } catch { /* history may not exist — fine */ }
      }
      if (!isCurrentSelection(seq, projectId) || s.running) return;
      const { resumed } = await deck.startSession(projectId, { resume: true, systemPrompt: activeAgentBody(project) });
      if (!isCurrentSelection(seq, projectId)) return;
      s.running = true;
      void dispatchNextQueued(projectId);
      const eng = engineLabel(engine);
      addInfo(projectId, resumed ? `${eng} session resumed — context restored` : `New ${eng} session started`);
      const ag = project.agentId ? agentById(project.agentId) : null;
      if (ag) addInfo(projectId, `Agent: ${ag.name}`);
      renderProjects();
      showProjectTerminalIfOpen(projectId);
    });
  }
  renderProjects();
  $('input').focus();
  selectSpan.end({
    projectId,
    engine,
    records: s.records.length,
    running: s.running,
    deferred: ['refreshBranch', 'renderTreeRoot', 'refreshChanges', 'restoreViewer', !s.running ? 'startSession' : null].filter(Boolean),
  });
}

async function createWorktreeFlow(projectId, { ticket = null } = {}) {
  const project = state.projects.find((p) => p.id === projectId);
  if (!project) return;

  const cur = await deck.gitBranch(project.dir);
  const branches = await deck.localBranches(project.dir);
  const mainName = branches.includes('main') ? 'main' : (branches.includes('master') ? 'master' : 'main');

  // 1) What to do: new branch (from current/main) or checkout an existing one
  const modeOpts = [];
  if (cur && cur !== mainName) modeOpts.push({ label: 'New branch', icon: 'i-lucide-git-branch-plus', meta: `from ${cur}`, value: '@current' });
  modeOpts.push({ label: 'New branch', icon: 'i-lucide-git-branch-plus', meta: `from ${mainName}`, value: mainName });
  modeOpts.push({ label: 'Use existing branch…', icon: 'i-lucide-git-branch', value: '@existing' });
  const mode = await promptMenu(projectAnchor(projectId), modeOpts);
  if (!mode) return;

  let branch;
  let base; // '' → from HEAD; branch name → from it; null → checkout existing (no -b)
  if (mode === '@existing') {
    const taken = new Set(state.projects.map((p) => p.name)); // highlight taken worktrees (by branch name)
    const chosen = await pickExistingBranch(project, cur, taken);
    if (!chosen) return;
    branch = chosen.name;
    // local branch → null (checkout existing); remote → base origin/x (tracking)
    base = chosen.base === undefined ? null : chosen.base;
  } else {
    base = mode === '@current' ? '' : mode;
    const baseLabel = mode === '@current' ? (cur || 'HEAD') : mode;
    branch = await promptText('New branch name', {
      desc: `Worktree branch (from ${baseLabel})`,
      value: ticket ? ticketBranchName(ticket) : '',
      placeholder: 'feature/my-task',
    });
    if (!branch) return;
  }

  // the worktree base folder is chosen once per project
  let dir = project.worktreesDir;
  if (!dir) {
    dir = await deck.pickDir(`Choose worktrees folder for "${project.name}"`);
    if (!dir) return;
    await deck.updateProject(projectId, { worktreesDir: dir });
  }

  addInfo(state.activeId, `Creating worktree "${branch}"…`);
  // base===null → checkout existing (createWorktree does add without -b on "already exists")
  const res = await deck.createWorktree(project.dir, dir, branch, base === null ? undefined : base);
  if (res.error) {
    alertModal(`Worktree failed:\n${res.error}`);
    return;
  }
  const newProj = await deck.addProject(res.path);
  if (newProj) {
    const patch = { parentId: projectId, ...(ticket ? { ticketLink: ticket } : {}) };
    await deck.updateProject(newProj.id, patch);
    Object.assign(newProj, patch);
  }
  await refreshProjects();
  if (newProj) {
    await selectProject(newProj.id);
    await maybeProvisionWorktree(newProj, project);
  }
  // Starting work on a ticket moves it into an in-progress status. Best-effort: never block or
  // undo the worktree if the tracker write fails.
  if (ticket && newProj) startTicketProgress(projectId, ticket);
  return newProj;
}

async function startTicketProgress(projectId, ticket) {
  try {
    const res = await deck.startTicket(projectId, ticket);
    if (res?.moved) addInfo(state.activeId, `Moved ${ticket.key} → ${res.to || 'In Progress'}`);
    else if (res?.reason) addInfo(state.activeId, `Ticket ${ticket.key} status unchanged: ${res.reason}`);
  } catch (error) {
    addInfo(state.activeId, `Could not update ${ticket.key} status: ${error?.message || error}`);
  }
}

export function createWorktreeForTicket(projectId, ticket) {
  return createWorktreeFlow(projectId, { ticket });
}

// Analyze a ticket inside its worktree's own chat session: open the worktree, then send the
// structured analysis prompt so the normal agent streams the review in chat (never blocking).
export async function analyzeTicketInWorktree(parentId, ticket) {
  const worktree = ticket?.worktrees?.[0];
  if (!worktree) return;
  closeProjectTickets();
  await openTicketWorktree(parentId, worktree);
  if (!(await waitForProjectSession(state.activeId))) {
    addInfo(state.activeId, 'Session is not ready yet — open the worktree and run Analyze again.');
    return;
  }
  let prompt;
  try { prompt = await deck.ticketAnalysisPrompt(parentId, ticket); }
  catch (error) { addInfo(state.activeId, `Could not build the analysis prompt: ${error?.message || error}`); return; }
  await send(prompt);
}

export async function openTicketWorktree(parentId, worktree) {
  let project = state.projects.find((item) => item.id === worktree.projectId || item.dir === worktree.path);
  if (!project) {
    project = await deck.addProject(worktree.path);
    if (!project) throw new Error('Could not open this worktree');
    await deck.updateProject(project.id, { parentId });
    await refreshProjects();
  }
  await selectProject(project.id);
}

// After a worktree is created, hand the baseline setup to the agent in the new worktree's own
// session. If the repo carries setup rules (.deck/worktree.json, compose, or docs), include them
// and record a manifest for later teardown.
async function maybeProvisionWorktree(newProj, parent) {
  let rules;
  try { rules = await deck.inspectWorktreeRules(newProj.dir); } catch { rules = { provision: false, config: null, signals: [] }; }
  if (!rules) rules = { provision: false, config: null, signals: [] };
  if (!Array.isArray(rules.signals)) rules.signals = [];

  const meta = await deck.prepareWorktree(newProj.id); // { label, composeProject, statePath }
  const worktree = { ...meta, configTeardown: rules.config?.teardown ?? null, provisioned: 'pending' };
  await deck.updateProject(newProj.id, { worktree });

  const signalText = rules.signals.length ? rules.signals.join(', ') : 'baseline';
  addInfo(newProj.id, `🌿 Provisioning local env for this worktree (signals: ${signalText})…`);
  const ready = await waitForProjectSession(newProj.id);
  if (!ready) {
    addInfo(newProj.id, 'Provision prompt was not sent because the agent session did not start.');
    return;
  }
  await send(buildProvisionPrompt(newProj, rules, worktree, parent), { label: '🌿 Provision worktree env' });
}

// Mount the ProjectList island. Call after the shell mounts.
export function initProjects() {
  deck.onProjectStartupStatus?.((projectId, startupStatus) => {
    const project = state.projects.find((item) => item.id === projectId);
    if (!project) return;
    project.startupStatus = startupStatus;
    renderProjects();
  });
  deck.onProjectTaskStatus?.((projectId, task) => {
    const project = state.projects.find((item) => item.id === projectId);
    if (!project) return;
    project.task = task;
    renderProjects();
  });
  mount(ProjectList, {
    target: $('project-list'),
    props: {
      onSelect: (id) => selectProject(id),
      onContextMenu: (e, id) => projectContextMenu(e, id),
      onRenameStart: (id) => startRenameProject(id),
      onRenameCommit: (id, val, save) => commitRenameProject(id, val, save),
    },
  });
}
