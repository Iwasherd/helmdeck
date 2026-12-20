// Reactive UI stores (Svelte 5 runes). app.js (plain JS) mutates these objects,
// .svelte components read them reactively — $state creates a proxy, so mutations
// from outside also trigger re-rendering. This is the bridge from imperative app.js to Svelte islands.

// Appearance theme: mode (user choice) + effective theme (see lib/theme.js).
export const themeStore = $state({ mode: 'auto', resolved: 'dark' });

// Context widgets (gauge + inspector) — moved to features/context (barrel re-exports).
export { ctxGauge, ctxPanelStore } from '../features/context/model.svelte.js';

// Chat ledger + "thinking" indicator — moved to features/chat (barrel re-exports).
export { thinking } from '../features/chat/model.svelte.js';

// Background tasks — moved to features/tasks (Phase 1). Barrel for import compatibility.
export { tasksStore } from '../features/tasks/model.svelte.js';

// Treemap — moved to features/treemap (barrel re-export for import compatibility).
export { treemapStore } from '../features/treemap/model.svelte.js';

// Code navigation popup — moved to features/code-nav (barrel re-export for import compatibility).
export { codeNav } from '../features/code-nav/model.svelte.js';

// Diff modal — moved to features/diff (barrel re-export for import compatibility).
export { diffModal } from '../features/diff/model.svelte.js';

// MCP servers — moved to features/mcp (barrel re-export for import compatibility).
export { mcpStore } from '../features/mcp/model.svelte.js';

// Prompts/agents libraries — moved to features (barrel re-exports for import compatibility).
export { promptsStore } from '../features/prompts/model.svelte.js';
export { agentsStore } from '../features/agents/model.svelte.js';

// Knowledge base manager — moved to features/kb (barrel re-export for import compatibility).
export { kbStore } from '../features/kb/model.svelte.js';

// Env panel — moved to features/env (barrel re-export for import compatibility).
export { envStore } from '../features/env/model.svelte.js';

// Projects sidebar — moved to features/projects (barrel re-export for import compatibility).
export { projectsStore } from '../features/projects/model.svelte.js';

// Changes panel — moved to features/changes (barrel re-export for import compatibility).
export { changesStore } from '../features/changes/model.svelte.js';

// File tree — moved to features/file-tree (barrel re-export for import compatibility).
export { treeStore } from '../features/file-tree/model.svelte.js';

// Chat ledger — moved to features/chat (barrel re-export for import compatibility).
export { chatStore } from '../features/chat/model.svelte.js';

// Composer autocomplete (Stage 9). Menu of slash commands and @-mentions: items —
// options, sel — selected index, pos — fixed position {left,width,bottom} (px),
// computed in app.js from the composer rect. mention.at — position of '@' for insertion.
// Composer autocomplete — moved to features/composer (barrel re-exports).
export { slashMenuStore, mentionMenuStore } from '../features/composer/model.svelte.js';

// snapshotRecords — moved to features/chat (barrel re-export).
export { snapshotRecords } from '../features/chat/model.svelte.js';

// Deep plain clone of any value from a $state store (strips proxies). Needed at
// the IPC boundary: ipcRenderer.send serializes via structured clone, and Svelte proxies
// cannot be cloned ("An object could not be cloned"). The rune is only allowed in .svelte.js.
export function snapshot(v) { return $state.snapshot(v); }

// Dependency graph — moved to features/dep-graph (barrel re-export for import compatibility).
export { depGraphStore } from '../features/dep-graph/model.svelte.js';
