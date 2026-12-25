// Task board of the ACTIVE project. The tasks and their conversations live in the main process
// (<userData>/project-boards/<projectId>.json) and are shared with the phone app; this store
// mirrors them for the side panel and for the open task that takes the place of the chat.
import deck from '../../shared/ipc/deck.js';

const EMPTY = { tasks: [], prompts: [], currentTaskId: '' };

export const boardStore = $state({
  projectId: null,
  ...EMPTY,
  openId: '', // the task shown instead of the chat
  messages: [], // conversation of the open task
  error: '',
});

export const openTask = () => boardStore.tasks.find((task) => task.id === boardStore.openId) || null;
export const pinnedTask = () => boardStore.tasks.find((task) => task.pinned) || null;
export const taskLabel = (task) => task?.key || task?.title || '';
export const taskProgress = (task) => (task.state === 'done'
  ? 'Done'
  : `Step ${task.step + 1} of ${task.steps.length} · ${task.steps[task.step]}`);

function applySnapshot(projectId, snapshot) {
  if (boardStore.projectId !== projectId || !Array.isArray(snapshot?.tasks)) return;
  const before = openTask()?.messageCount;
  boardStore.tasks = snapshot.tasks;
  boardStore.prompts = snapshot.prompts || [];
  boardStore.currentTaskId = snapshot.currentTaskId || '';
  boardStore.error = '';
  const task = openTask();
  if (!task) closeTask();
  else if (task.messageCount !== before) void loadMessages();
}

// Runs a board call and shows its error in the panel instead of losing it.
async function run(projectId, call) {
  try {
    applySnapshot(projectId, await call());
  } catch (err) {
    if (boardStore.projectId === projectId) boardStore.error = err?.message || String(err);
  }
}

async function loadMessages() {
  const { projectId, openId } = boardStore;
  try {
    const messages = await deck.boardMessages(projectId, openId);
    if (boardStore.projectId === projectId && boardStore.openId === openId) boardStore.messages = messages;
  } catch (err) {
    if (boardStore.projectId === projectId) boardStore.error = err?.message || String(err);
  }
}

export function switchBoardProject(projectId) {
  if (boardStore.projectId === projectId) return;
  Object.assign(boardStore, { projectId, ...EMPTY, error: '' });
  closeTask();
  if (projectId && typeof deck.boardTasks === 'function') void run(projectId, () => deck.boardTasks(projectId));
}

export function showTask(taskId) {
  if (boardStore.openId === taskId) return;
  boardStore.openId = taskId;
  boardStore.messages = [];
  void loadMessages();
}

export function closeTask() {
  boardStore.openId = '';
  boardStore.messages = [];
}

export function updateTask(taskId, patch) {
  const { projectId } = boardStore;
  return run(projectId, () => deck.updateBoardTask(projectId, taskId, patch));
}

export function removeTask(taskId) {
  const { projectId } = boardStore;
  return run(projectId, () => deck.removeBoardTask(projectId, taskId));
}

export function savePrompt(prompt) {
  const { projectId } = boardStore;
  return run(projectId, () => deck.saveBoardPrompt(projectId, prompt));
}

export function removePrompt(promptId) {
  const { projectId } = boardStore;
  return run(projectId, () => deck.removeBoardPrompt(projectId, promptId));
}

// The task a message written right now belongs to (null in the project chat).
export function taskForSend(projectId) {
  return projectId === boardStore.projectId && openTask() ? boardStore.openId : null;
}

// Records for the chat log while a task is open: the stored conversation, then the live answer
// of this task. Cards that wait for the user stay reachable whatever task they belong to.
export function taskRecords(records) {
  const stored = boardStore.messages.map((message) => ({
    id: `task-${message.id}`, kind: 'bubble', cls: message.role, text: message.text, ts: message.ts,
  }));
  const live = boardStore.currentTaskId === boardStore.openId;
  return [...stored, ...records.filter((record) => (
    record.kind === 'bubble'
      ? live && record.cls === 'assistant' && record.streaming
      : (record.kind === 'perm' || record.kind === 'question') && !record.resolved))];
}

deck.onBoardChanged?.(applySnapshot);
