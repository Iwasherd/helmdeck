// "Open Project" browser logic: navigate directories via the IPC gateway.
import deck from '../../shared/ipc/deck.js';
import { openProjectStore } from './model.svelte.js';

export async function openOpenProject(startDir) {
  Object.assign(openProjectStore, { open: true, current: startDir || '/', entries: [] });
  await navigate(openProjectStore.current);
}

export async function navigate(dir) {
  openProjectStore.current = dir;
  let entries = [];
  try { entries = (await deck.readDir(dir)).filter((e) => e.isDir); } catch { entries = []; }
  openProjectStore.entries = entries;
}

export function closeOpenProject() { openProjectStore.open = false; }
