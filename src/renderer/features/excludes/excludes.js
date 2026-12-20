// Excludes dialog logic (store ops only; IPC + tree refresh are orchestrated by app.js,
// which owns refreshProjects/renderTreeRoot).
import { excludesStore } from './model.svelte.js';

export function openExcludes(projectId, excludes) {
  Object.assign(excludesStore, { open: true, projectId, list: [...(excludes || [])] });
}

export function closeExcludes() { excludesStore.open = false; }

export function setExcludes(excludes) { excludesStore.list = [...(excludes || [])]; }
