// ViewModels for the chat feature.
// chatStore.records — reference to the active session's record array (in app.js); the same
// plain objects, so record mutations (stream, tool result, resolve) show up in both. Reactivity
// is via rev: app.js bumps rev after changes, ChatLog re-renders the window. winStart — first
// rendered index (virtualization); scrollReq — "scroll to bottom" request counter.
export const chatStore = $state({ records: [], winStart: 0, rev: 0, scrollReq: 0 });

// "Agent is working" indicator for the active project (think|read|search|edit|run|web).
export const thinking = $state({ busy: false, activity: 'think', busyStart: 0 });

// Chat header (active project). active — chat view shown (vs empty-state); title/status —
// project name + cwd/status line; branch/agent/model — chip texts ('' means the chip is
// hidden). The chips keep their onclick anchors in app.js; only text/visibility is reactive.
export const chatHeader = $state({
  active: false,
  title: '',
  status: '',
  branch: '',
  agent: '',
  engine: '',
  model: '',
});

// Flat snapshot of the current ledger (to persist the outgoing project on switch).
// $state.snapshot is a rune (only in .svelte.js), so this bridge for app.js lives here.
export function snapshotRecords() { return $state.snapshot(chatStore.records); }
