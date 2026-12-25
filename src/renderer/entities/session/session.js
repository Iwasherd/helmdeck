// Domain model: the authoritative app state (projects + per-project sessions).
//
// This state is intentionally FLAT and plain (no Svelte runes): the active project
// is projected into reactive feature stores (chatStore/tasksStore/ctxGauge/...), while
// this layer stays a plain object + Map. Proxying the whole session tree would clone-bomb
// the ~140 deck.* call sites on the IPC boundary and double up reactivity with the stream.
//
// Pure ops only here (no DOM, no IPC). app.js mutates `state` and reads the projections.

// Per-project session UI state. Collections are plain Map/Set (not reactive) — the view
// reads reactive projections of the active project, not these structures directly.
export function createSession() {
  return {
    running: false,
    busy: false,
    sending: false, // renderer is preparing / handing one message to the session
    streamId: null, // id of the current assistant stream record (or null)
    records: [], // message ledger (plain records; the active project mirrors chatStore)
    historyLoaded: false,
    slashCommands: [],
    tasks: new Map(), // task_id -> { type, status, description, command }
    pending: 0, // open permission/question requests in this project
    ctxTokens: 0, // approximate context size (tokens of the last request)
    ctxWindow: 200000, // model context window size
    activity: 'think', // what the agent is doing now (for the indicator)
    busyStart: 0,
    ctxFiles: new Set(), // files read/edited in this session
    injectedPins: new Set(), // pinned files already sent into this session
    injectedKb: new Set(), // KB entries already auto-injected into this session
    model: '',
    engine: 'claude', // active agent engine for this session (see lib/engines.js)
    seed: null, // silent-handoff transcript to prepend to the next message
    locked: false, // composer locked during a system op (engine handoff / compaction)
    lockLabel: '', // banner text shown while locked
    handoffPending: false, // a context-transfer priming turn is in flight
    compacting: false, // a /compact turn is in flight
    requestQueue: [], // outgoing requests waiting for the current agent turn to finish
    queueDispatchingId: null, // guarded async handoff from Helmdeck's queue to the engine
    // left-panel state (preserved across project switches)
    sideTab: 'files',
    commitChecked: new Set(), // paths selected for commit
    commitMsg: '',
    treeExpanded: new Set(), // expanded tree folders (rel paths)
  };
}

// Authoritative flat state. Singleton: imported by app.js (same reference, so
// `state.projects = ...` etc. keep working without touching call sites).
export const state = {
  projects: [],
  activeId: null,
  sessions: new Map(), // projectId -> session ui state
};

// Lazily get (or create) the session state for a project. Memoized in the Map.
export function sessionState(projectId) {
  if (!state.sessions.has(projectId)) state.sessions.set(projectId, createSession());
  return state.sessions.get(projectId);
}

// The currently selected project record, or undefined when none is active.
export function activeProject() {
  return state.projects.find((p) => p.id === state.activeId);
}
