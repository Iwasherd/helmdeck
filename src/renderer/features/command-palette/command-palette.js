// Central command palette (⌘K). Aggregates navigation commands (injected by the shell),
// Helmdeck actions and the agent's slash commands into one searchable list. The view is
// CommandPalette.svelte; this is the logic layer (no DOM). Navigation commands are injected
// via configureCommandPalette so this module never imports the shell/App layer (no cycles).
import { paletteStore } from './model.svelte.js';
import { state, sessionState } from '../../entities/session/session.js';
import { deckActions, CMD_DESCRIPTIONS, runSlashCommand } from '../command-menu/command-menu.js';

let navCommands = [];

// Register the workspace navigation commands (Chat / Source control / Editor / search / theme).
export function configureCommandPalette({ nav } = {}) { if (Array.isArray(nav)) navCommands = nav; }

// Build the full command list for the current state: nav + Helmdeck actions + slash commands.
export function allCommands() {
  const items = [];
  for (const n of navCommands) {
    items.push({ group: 'Go to', icon: n.icon || 'i-lucide-arrow-right', title: n.title, sub: n.sub || '', run: n.run });
  }
  for (const a of deckActions()) {
    items.push({ group: 'Helmdeck', icon: 'i-lucide-sparkles', title: a.name, sub: a.desc || '', run: a.run });
  }
  const s = state.activeId ? sessionState(state.activeId) : null;
  for (const c of (s?.slashCommands || [])) {
    items.push({ group: 'Slash commands', icon: 'i-lucide-terminal', title: '/' + c, sub: CMD_DESCRIPTIONS[c] || '', mono: true, run: () => runSlashCommand(c) });
  }
  return items;
}

// Pure: case-insensitive substring filter over title + sub.
export function filterCommands(items, query) {
  const q = (query || '').trim().toLowerCase();
  if (!q) return items;
  return items.filter((it) => `${it.title} ${it.sub || ''}`.toLowerCase().includes(q));
}

export function openPalette() { Object.assign(paletteStore, { open: true, query: '', selected: 0 }); }
export function closePalette() { paletteStore.open = false; }
export function togglePalette() { if (paletteStore.open) closePalette(); else openPalette(); }
export function onQuery(q) { paletteStore.query = q; paletteStore.selected = 0; }

// Move the selection by dir, wrapping within [0, count).
export function move(dir, count) {
  if (count <= 0) { paletteStore.selected = 0; return; }
  paletteStore.selected = (paletteStore.selected + dir + count) % count;
}

export function runItem(item) { if (!item) return; closePalette(); item.run(); }
