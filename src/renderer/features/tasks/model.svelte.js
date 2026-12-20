// ViewModel for the background-tasks feature: reactive projection of the active project's tasks.
// list — sorted array of {id, type, status, description, command, outputFile}.
// active — count of running/pending/paused tasks (drives the Session-menu badge).
// Filled by features/tasks/tasks.js (refreshTasks/renderTasks); rendered by BackgroundTasks.svelte.
export const tasksStore = $state({ list: [], active: 0 });
