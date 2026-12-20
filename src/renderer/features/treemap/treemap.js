// Treemap modal logic: write the store. Data is built by callers (changemap/context map).
import { treemapStore } from './model.svelte.js';

export function openTreemap(title, legend, items, onClick) {
  Object.assign(treemapStore, { title, legend: legend || '', items, onClick: onClick || null, open: true });
}

export function closeTreemap() { treemapStore.open = false; }
