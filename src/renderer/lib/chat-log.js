// Pure data model of the chat feed (Stage 8 of the Svelte migration).
// The feed used to keep DOM nodes in s.log; now it is an array of FLAT records
// rendered by ChatLog.svelte. Only data + window math live here —
// no DOM, no IPC, so everything is deterministic and testable.
//
// Record kinds (kind):
//   bubble  { id, kind:'bubble', cls, text, model?, streaming?, link? }
//   prompt  { id, kind:'prompt', label, fullText }
//   tool    { id, kind:'tool', toolId, name, input, status:'pending'|'done'|'error', resultText }
//   perm    { id, kind:'perm', requestId, toolName, input, decisionReason, resolved:null|label }
//   question{ id, kind:'question', requestId, questions, input, resolved:null|label }
//   traceCached { id, kind:'traceCached', symbol, filePath, mins }

export const MAX_RENDERED = 100; // how many records to keep in the DOM (virtualization)
export const LOAD_BATCH = 50; // how many to load when scrolling up

let _seq = 0;
// Monotonic id for keyed {#each} (Date.now is unavailable in workflow scripts,
// and a counter is more reliable anyway — stable and unique within a render session).
export function nextId() { _seq += 1; return _seq; }

// Record factory: assigns id and kind, spreads the remaining fields.
// Bubbles also get a creation timestamp (topic references order/disambiguate by it).
export function rec(kind, props = {}) {
  const record = { id: nextId(), kind, ...props };
  if (kind === 'bubble' && record.ts == null) record.ts = Date.now();
  return record;
}

// Persisted ledgers survive renderer restarts while the in-memory sequence does not.
// Advance the sequence past restored numeric ids and repair old duplicate/missing ids.
export function normalizeRecordIds(records = []) {
  const list = Array.isArray(records) ? records : [];
  for (const record of list) {
    if (Number.isSafeInteger(record?.id) && record.id > _seq) _seq = record.id;
  }

  const seen = new Set();
  return list.map((record) => {
    if (!record || typeof record !== 'object') return record;
    const key = record.id == null ? null : `${typeof record.id}:${String(record.id)}`;
    if (key && !seen.has(key)) {
      seen.add(key);
      return record;
    }
    const id = nextId();
    seen.add(`number:${id}`);
    return { ...record, id };
  });
}

// First rendered index of the window: show at most MAX of the latest records.
export function computeWinStart(len, max = MAX_RENDERED) { return Math.max(0, len - max); }

// Where to move the window start when loading older records (scroll up).
export function olderStart(winStart, batch = LOAD_BATCH) { return Math.max(0, winStart - batch); }

// How many records are currently rendered (for trimming the window at the bottom on autoscroll).
export function renderedCount(len, winStart) { return Math.max(0, len - winStart); }

// A stream tick changes one record, not every completed tool card in the window.
// Keep unchanged snapshots stable so keyed rows can skip parsing output and input
// previews. Nested tool inputs / attachments are immutable after insertion. The
// question controls mutate nested picks in place, so they still refresh on rev.
export function createRecordSnapshots() {
  const snapshots = new WeakMap();
  return (record) => {
    const previous = snapshots.get(record);
    const keys = Object.keys(record);
    if (record.kind !== 'question' && previous && keys.length === Object.keys(previous).length
      && keys.every((key) => Object.is(record[key], previous[key]))) return previous;
    const next = { ...record };
    snapshots.set(record, next);
    return next;
  };
}

// Find a tool card by tool_use_id (to attach the result).
export function findTool(records, toolId) {
  return records.find((r) => r.kind === 'tool' && r.toolId === toolId) || null;
}
