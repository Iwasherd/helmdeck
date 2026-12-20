// Background-tasks logic: pure list building + orchestration (IPC via the gateway).
import deck from '../../shared/ipc/deck.js';
import { tasksStore } from './model.svelte.js';

// Active statuses (shared: panel badge and project badge in the sidebar).
export const TASK_ACTIVE = new Set(['running', 'pending', 'paused']);

// Map<id,task> → array for rendering, active first. Pure.
export function buildTaskList(tasksMap) {
  const list = [...tasksMap.entries()].map(([id, t]) => ({ id, ...t }));
  list.sort((a, b) => (TASK_ACTIVE.has(b.status) ? 1 : 0) - (TASK_ACTIVE.has(a.status) ? 1 : 0));
  return list;
}

// How many tasks are active in a set (array or iterator). Pure.
export function activeCount(tasks) {
  let n = 0;
  for (const t of tasks) if (TASK_ACTIVE.has(t.status)) n += 1;
  return n;
}

// Write the active project's tasks into the reactive store.
export function refreshTasks(tasksMap) {
  tasksStore.list = buildTaskList(tasksMap);
}

// Refresh the task list + the reactive badge count for a session.
export function renderTasks(s) {
  refreshTasks(s.tasks);
  tasksStore.active = activeCount(tasksStore.list);
}

// Cancel a task.
export function stopTask(projectId, taskId) {
  deck.stopTask(projectId, taskId);
}

// Load a task's captured output from file (size-capped).
export async function loadOutput(path) {
  try { const txt = await deck.readFile(path); return (txt || '').slice(0, 20000); }
  catch { return '(failed to read output)'; }
}
