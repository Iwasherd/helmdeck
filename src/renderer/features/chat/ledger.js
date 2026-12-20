// Chat ledger: the message-record model for projects (data only, no DOM).
// The active project's source of truth is chatStore.records (reactive proxy); background
// projects accumulate in s.records (plain). Reactivity is via chatStore.rev bumps — the
// rev++/clone bridge semantics are owned here and must not change.
import { chatStore } from './model.svelte.js';
import { state, sessionState } from '../../entities/session/session.js';
import { rec, computeWinStart, normalizeRecordIds } from '../../lib/chat-log.js';
import deck from '../../shared/ipc/deck.js';
import { toolResultText } from '../../../shared/tool-result-text.js';

const MAX_PERSISTED_RECORDS = 300;
const MAX_PERSISTED_TEXT_CHARS = 128 * 1024;
const MAX_PERSISTED_TOOL_RESULT_CHARS = 64 * 1024;
const persistTimers = new Map();

function clippedText(value, maxChars) {
  const text = String(value || '');
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars)}\n\n[Deck clipped ${text.length - maxChars} chars from persisted chat history]`;
}

function persistableRecord(r) {
  if (!r || typeof r !== 'object') return null;
  if (r.kind === 'bubble') {
    return {
      id: r.id, kind: 'bubble', cls: r.cls, text: clippedText(r.text, MAX_PERSISTED_TEXT_CHARS),
      ...(Array.isArray(r.pastes) && r.pastes.length ? { pastes: r.pastes.map((p) => ({
        id: p.id, chars: p.chars || 0, lines: p.lines || 0, preview: p.preview || '',
      })) } : {}),
      ...(r.model ? { model: r.model } : {}),
      ...(Number.isFinite(r.ts) ? { ts: r.ts } : {}),
      ...(r.link ? { link: r.link } : {}),
      ...(r.streaming ? { streaming: false } : {}),
    };
  }
  if (r.kind === 'prompt') {
    return { id: r.id, kind: 'prompt', label: r.label || '', fullText: clippedText(r.fullText, MAX_PERSISTED_TEXT_CHARS), open: !!r.open };
  }
  if (r.kind === 'tool') {
    return {
      id: r.id, kind: 'tool', toolId: r.toolId, name: r.name || '', input: r.input || {},
      status: r.status === 'error' ? 'error' : (r.status === 'done' ? 'done' : 'pending'),
      resultText: clippedText(r.resultText, MAX_PERSISTED_TOOL_RESULT_CHARS),
      expanded: r.expanded,
    };
  }
  if (r.kind === 'traceCached') {
    return { id: r.id, kind: 'traceCached', symbol: r.symbol || '', filePath: r.filePath || '', mins: r.mins || 1 };
  }
  return null;
}

function persistedRecords(projectId) {
  const records = liveRecords(projectId);
  const saved = [];
  // Bound serialization before touching payloads. A long-lived session can
  // contain thousands of older records which will not be written at all.
  for (let i = records.length - 1; i >= 0 && saved.length < MAX_PERSISTED_RECORDS; i -= 1) {
    const record = persistableRecord(records[i]);
    if (record) saved.push(record);
  }
  return saved.reverse();
}

function schedulePersist(projectId) {
  if (!projectId || typeof deck.updateProject !== 'function') return;
  clearTimeout(persistTimers.get(projectId));
  persistTimers.set(projectId, setTimeout(() => {
    persistTimers.delete(projectId);
    deck.updateProject(projectId, { chatRecords: persistedRecords(projectId) }).catch?.(() => {});
  }, 500));
}

// Where a project's records live: active → reactive store, background → s.records.
export function liveRecords(projectId) {
  return projectId === state.activeId ? chatStore.records : sessionState(projectId).records;
}

// Re-render the active project's ledger (after a record mutation).
export function touchChat(projectId) {
  if (projectId === state.activeId) chatStore.rev += 1;
  schedulePersist(projectId);
}

// Coalesced re-render for high-frequency streaming: the record text is already updated;
// bump rev at most once per animation frame so a fast token stream can't flood the
// renderer (one slow project's stream then can't freeze the whole UI).
let touchScheduled = false;
export function touchChatThrottled(projectId) {
  if (projectId !== state.activeId) return;
  if (touchScheduled) return;
  touchScheduled = true;
  const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (fn) => setTimeout(fn, 16);
  raf(() => { touchScheduled = false; chatStore.rev += 1; });
}

// Find a record by id in a project's ledger (active → reactive proxy element).
export function findRec(projectId, id) { return liveRecords(projectId).find((r) => r.id === id) || null; }

// Append a record to a project's ledger; return the STORED element (for the active project
// that is the reactive chatStore.records proxy, whose mutations are reactive).
export function addNode(projectId, record) {
  const arr = liveRecords(projectId);
  arr.push(record);
  touchChat(projectId);
  schedulePersist(projectId);
  return arr[arr.length - 1];
}

export function addNodes(projectId, records) {
  const arr = liveRecords(projectId);
  const start = arr.length;
  arr.push(...records);
  touchChat(projectId);
  schedulePersist(projectId);
  return arr.slice(start);
}

// Project switch: show s.records as a fresh reactive array.
export function renderMessageWindow(s) {
  s.records = normalizeRecordIds(s.records);
  chatStore.records = s.records;
  chatStore.winStart = computeWinStart(s.records.length);
  chatStore.rev += 1;
  chatStore.scrollReq += 1; // scroll to bottom
}

export function addBubble(projectId, cls, text, extra = {}) {
  return addNode(projectId, rec('bubble', { cls, text, ...extra }));
}

export function addInfo(projectId, text, extra = {}) {
  return addBubble(projectId, 'info', text, extra);
}

// Collapsible system-prompt card: "what we ask" + expand to the full text.
export function addCollapsiblePrompt(projectId, label, fullText) {
  return addNode(projectId, rec('prompt', { label, fullText, open: false }));
}

// Tool card record (status:'pending'). ChatLog renders the input preview + edit diff.
export function addToolCard(projectId, toolUseId, name, input) {
  return addNode(projectId, rec('tool', { toolId: toolUseId, name, input, status: 'pending', resultText: '' }));
}

// tool_result.content arrives as a string or an array of {type:'text', text} blocks.
export function extractToolResultText(content) {
  return toolResultText(content);
}

// Set the result on a tool card (by tool_use_id). Mutate the record; ChatLog re-renders
// the status + output (expand/collapse owned by the component).
export function completeToolCard(projectId, toolUseId, isError, resultText = '') {
  const r = liveRecords(projectId).find((x) => x.kind === 'tool' && x.toolId === toolUseId);
  if (!r) return;
  r.status = isError ? 'error' : 'done';
  r.resultText = resultText || '';
  touchChat(projectId);
  schedulePersist(projectId);
}

// Persist the current ledger immediately enough for project switches / app shutdown paths.
export function persistChatRecords(projectId) {
  if (!projectId || typeof deck.updateProject !== 'function') return Promise.resolve();
  clearTimeout(persistTimers.get(projectId));
  persistTimers.delete(projectId);
  return deck.updateProject(projectId, { chatRecords: persistedRecords(projectId) }).catch?.(() => {});
}
