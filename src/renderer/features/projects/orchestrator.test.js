import { beforeEach, expect, it, vi } from 'vitest';
import { state, sessionState } from '../../entities/session/session.js';
import { chatHeader } from '../chat/model.svelte.js';
import { selectProject, createWorktreeForTicket, openTicketWorktree, dispatchMonitorTask } from './orchestrator.js';
import deck from '../../shared/ipc/deck.js';
import { promptMenu } from '../../shared/ui/context-menu.svelte.js';
import { promptText } from '../../shared/ui/prompt.svelte.js';
import { send, queueProjectRequest } from '../composer/composer.js';

vi.mock('../../shared/ipc/deck.js', () => ({ default: {
  setLastOpened: vi.fn(), getProject: vi.fn(), gitBranch: vi.fn(), localBranches: vi.fn(),
  createWorktree: vi.fn(), addProject: vi.fn(), updateProject: vi.fn(), listProjects: vi.fn(),
  inspectWorktreeRules: vi.fn(), prepareWorktree: vi.fn(), startSession: vi.fn(),
} }));
vi.mock('../../shared/ui/context-menu.svelte.js', () => ({ promptMenu: vi.fn(), showContextMenu: vi.fn() }));
vi.mock('../../shared/ui/prompt.svelte.js', () => ({ promptText: vi.fn(), alertModal: vi.fn() }));
vi.mock('../excludes/excludes.js', () => ({ openExcludes: vi.fn() }));
vi.mock('../branch-picker/branch-picker.js', () => ({ pickExistingBranch: vi.fn() }));
vi.mock('../chat/ledger.js', () => ({ renderMessageWindow: vi.fn(), addInfo: vi.fn(), persistChatRecords: vi.fn() }));
vi.mock('../chat/thinking.js', () => ({ renderContextGauge: vi.fn(), syncThinking: vi.fn() }));
vi.mock('../side-panel/side-panel.js', () => ({ switchSideTab: vi.fn() }));
vi.mock('./projects.js', () => ({ renderProjects: vi.fn() }));
vi.mock('../tasks/tasks.js', () => ({ renderTasks: vi.fn() }));
vi.mock('../git/git.js', () => ({ setCommitChecked: vi.fn(), refreshBranch: vi.fn(), refreshChanges: vi.fn() }));
vi.mock('../viewer/viewer.js', () => ({ saveViewerState: vi.fn(), restoreViewer: vi.fn(), closeViewer: vi.fn() }));
vi.mock('../composer/composer.js', () => ({ clearPastedChunks: vi.fn(), dispatchNextQueued: vi.fn(), queueProjectRequest: vi.fn(), send: vi.fn(), setComposerText: vi.fn(), syncRequestQueue: vi.fn() }));
vi.mock('../file-tree/file-tree.js', () => ({ renderTreeRoot: vi.fn() }));
vi.mock('../file-index/file-index.js', () => ({ resetFileIndex: vi.fn() }));
vi.mock('../session-events/session-events.js', () => ({ renderHistory: vi.fn() }));
vi.mock('../terminal/terminal.js', () => ({ showProjectTerminalIfOpen: vi.fn() }));
vi.mock('../composer/lock.js', () => ({ syncComposerLock: vi.fn() }));
vi.mock('../command-menu/command-menu.js', () => ({ restartFresh: vi.fn() }));
vi.mock('../header-menus/header-menus.js', () => ({ closeAllHeaderMenus: vi.fn() }));
vi.mock('./ProjectList.svelte', () => ({ default: {} }));
vi.mock('../../shared/runtime/monitor.js', () => ({ monitorEvent: vi.fn(), beginRendererSpan: () => ({ end() {}, fail() {} }) }));
vi.mock('../../shared/runtime/effects.js', () => ({ createLatestEffectQueue: () => ({ restart: () => 1, isCurrent: () => true, schedule: vi.fn() }) }));

beforeEach(() => {
  state.activeId = null;
  state.sessions.clear();
  state.projects = [
    { id: 'claude', name: 'Claude project', dir: '/claude', engine: 'claude', model: 'opus', chatRecords: [] },
    { id: 'codex', name: 'Codex project', dir: '/codex', engine: 'codex', codexModel: 'gpt-test', chatRecords: [] },
  ];
  document.body.innerHTML = '<textarea id="input"></textarea><ul id="project-list"><li data-pid="claude"></li><li data-pid="codex"></li></ul>';
});

it('creates a ticket worktree through the existing creation and baseline provisioning flow', async () => {
  const ticket = { live: true, provider: 'linear', key: 'AIR-12', title: 'Repair routing', url: 'https://tracker/12' };
  const parent = state.projects[0];
  parent.worktreesDir = '/worktrees';
  const child = { id: 'new', dir: '/worktrees/air-12-repair-routing', name: 'air-12-repair-routing', engine: 'claude', chatRecords: [] };
  sessionState(child.id).running = true;
  deck.gitBranch.mockResolvedValue('main');
  deck.localBranches.mockResolvedValue(['main']);
  promptMenu.mockResolvedValue('main');
  promptText.mockResolvedValue('air-12-repair-routing');
  deck.createWorktree.mockResolvedValue({ path: child.dir, ok: true });
  deck.addProject.mockResolvedValue(child);
  deck.listProjects.mockResolvedValue({ projects: [...state.projects, child] });
  deck.inspectWorktreeRules.mockResolvedValue({ provision: false, signals: [] });
  deck.prepareWorktree.mockResolvedValue({ label: 'deck.worktree=new', composeProject: 'deck_wt_new', statePath: '/outside/new.json' });
  const created = await createWorktreeForTicket(parent.id, ticket);
  expect(created.id).toBe('new');
  expect(promptText).toHaveBeenCalledWith('New branch name', expect.objectContaining({ value: 'air-12-repair-routing' }));
  expect(deck.createWorktree).toHaveBeenCalledWith(parent.dir, '/worktrees', 'air-12-repair-routing', 'main');
  expect(deck.updateProject).toHaveBeenCalledWith('new', { parentId: parent.id, ticketLink: ticket });
  expect(deck.prepareWorktree).toHaveBeenCalledWith('new');
  expect(send).toHaveBeenCalledWith(expect.stringContaining('copy every .env* file from the parent checkout'), { label: '🌿 Provision worktree env' });
});

it('registers an existing Git worktree without creating or provisioning it again', async () => {
  const child = { id: 'existing', dir: '/existing', name: 'existing', engine: 'claude', chatRecords: [] };
  sessionState(child.id).running = true;
  deck.addProject.mockClear().mockResolvedValue(child);
  deck.createWorktree.mockClear();
  deck.prepareWorktree.mockClear();
  deck.listProjects.mockResolvedValue({ projects: [...state.projects, child] });
  await openTicketWorktree('claude', { path: child.dir, projectId: null });
  expect(deck.addProject).toHaveBeenCalledWith('/existing');
  expect(deck.updateProject).toHaveBeenCalledWith('existing', { parentId: 'claude' });
  expect(deck.createWorktree).not.toHaveBeenCalled();
  expect(deck.prepareWorktree).not.toHaveBeenCalled();
});

it.each([true, false])('updates engine and model together without waiting for session start (running=%s)', async (running) => {
  for (const project of state.projects) sessionState(project.id).running = running;
  await selectProject('codex');
  expect(chatHeader.engine).toContain('Codex');
  expect(chatHeader.model).toContain('gpt-test');
  await selectProject('claude');
  expect(chatHeader.engine).toContain('Claude');
  expect(chatHeader.model).toContain('Opus');
  expect(chatHeader.model).not.toContain('gpt-test');
  await selectProject('codex');
  expect(chatHeader.model).toContain('gpt-test');
});

it('starts a background worktree session once without switching projects and queues the monitor tasks', async () => {
  state.activeId = 'claude';
  const history = [{ id: 'r1', kind: 'bubble', cls: 'user', text: 'earlier work' }];
  state.projects[1].chatRecords = undefined;
  deck.getProject.mockResolvedValue({ chatRecords: history });
  deck.startSession.mockClear().mockResolvedValue({ resumed: true });
  queueProjectRequest.mockClear();

  await Promise.all([
    dispatchMonitorTask({ projectId: 'codex', label: 'CI failed', prompt: 'Fix the pipeline' }),
    dispatchMonitorTask({ projectId: 'codex', label: 'Comments', prompt: 'Discuss the comments' }),
  ]);

  expect(state.activeId).toBe('claude');
  expect(deck.startSession).toHaveBeenCalledTimes(1);
  expect(deck.startSession).toHaveBeenCalledWith('codex', expect.objectContaining({ resume: true }));
  expect(sessionState('codex').running).toBe(true);
  expect(sessionState('codex').records).toEqual(history);
  expect(queueProjectRequest.mock.calls.map(([id, text, { label }]) => [id, text, label])).toEqual([
    ['codex', 'Fix the pipeline', 'CI failed'],
    ['codex', 'Discuss the comments', 'Comments'],
  ]);
});

it('reports monitor task delivery steps back to the main process', async () => {
  state.activeId = 'claude';
  sessionState('codex').running = false;
  deck.startSession.mockClear().mockResolvedValue({ resumed: true });
  deck.reportMonitorDispatch = vi.fn();
  queueProjectRequest.mockClear();

  await dispatchMonitorTask({ projectId: 'codex', dispatchId: 'd1', label: 'CI failed', prompt: 'Fix the pipeline' });
  queueProjectRequest.mock.calls[0][2].onStatus('delivered');
  await dispatchMonitorTask({ projectId: 'gone', dispatchId: 'd2', label: 'CI failed', prompt: 'Fix' });

  expect(deck.reportMonitorDispatch.mock.calls).toEqual([
    ['d1', 'starting', ''], ['d1', 'queued', ''], ['d1', 'delivered', ''],
    ['d2', 'failed', 'Checkout is no longer open in Helmdeck'],
  ]);
});
