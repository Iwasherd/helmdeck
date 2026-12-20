// Pure helpers for topic tabs: filtering the ledger, the agent-facing prefix, and
// collecting bubbles for classification. No stores, no IPC.
import { recordHash } from '../../lib/record-hash.js';

export const CLASSIFY_TEXT_CHARS = 1500;

const isBubble = (r) => r?.kind === 'bubble';
const isChatBubble = (r) => isBubble(r) && (r.cls === 'user' || r.cls === 'assistant');

// Hash of a bubble, memoized per (record, text): streaming rewrites `text` on one record while
// the rest of a long ledger keeps its cached hashes.
const hashCache = new WeakMap();
export function bubbleHash(record) {
  const text = record.text ?? '';
  const cached = hashCache.get(record);
  if (cached && cached.text === text && cached.cls === record.cls) return cached.h;
  const h = recordHash(record.cls, text);
  hashCache.set(record, { text, cls: record.cls, h });
  return h;
}

// Records of the bound turn: from the user bubble that started it until the next user bubble
// that is not part of the topic. Lets the live (streaming) answer show up before its refs exist.
function* turnSpan(records, fromId, hashSet) {
  if (fromId == null) return;
  let inSpan = false;
  for (const r of records) {
    if (r?.id === fromId) { inSpan = true; yield r; continue; }
    if (!inSpan) continue;
    if (isBubble(r) && r.cls === 'user' && !hashSet.has(bubbleHash(r))) return;
    yield r;
  }
}

// A permission/question card that still waits for the user must stay reachable from every tab.
export function isPendingInteraction(r) {
  return (r?.kind === 'perm' || r?.kind === 'question') && !r.resolved;
}

// Records shown in a topic tab, in ledger order: bubbles referenced by the topic, the live
// answer of the turn bound to it (`fromId`), and pending permission/question cards.
export function filterRecordsForTopic(records, hashSet, { fromId = null } = {}) {
  const live = new Set();
  for (const r of turnSpan(records, fromId, hashSet)) if (isBubble(r) && r.cls === 'assistant') live.add(r);
  return records.filter((r) => {
    if (isPendingInteraction(r)) return true;
    if (!isChatBubble(r)) return false;
    return live.has(r) || r.id === fromId || hashSet.has(bubbleHash(r));
  });
}

// Settled assistant bubbles of the bound turn → topic references.
export function collectTurnRefs(records, fromId, hashSet) {
  const refs = [];
  for (const r of turnSpan(records, fromId, hashSet)) {
    if (!isBubble(r) || r.cls !== 'assistant' || r.streaming || !String(r.text || '').trim()) continue;
    refs.push({ ts: r.ts || 0, h: bubbleHash(r), cls: 'assistant' });
  }
  return refs;
}

// Last `limit` settled user/assistant bubbles as classifier input.
export function classifiableBubbles(records, limit = 30) {
  const items = [];
  for (let i = records.length - 1; i >= 0 && items.length < limit; i -= 1) {
    const r = records[i];
    if (!isChatBubble(r) || r.streaming) continue;
    const text = String(r.text || '').trim();
    if (!text) continue;
    items.push({ ts: r.ts || 0, h: bubbleHash(r), cls: r.cls, text: text.slice(0, CLASSIFY_TEXT_CHARS) });
  }
  return items.reverse();
}

export function topicLabel(topic) {
  return topic?.key || topic?.title || '';
}

// Header prepended to what the agent receives when the user writes from a topic tab.
export function topicSendPrefix(topic) {
  if (!topic) return '';
  const head = `[Deck topic tab: ${topic.key ? `${topic.key} — ` : ''}${topic.title || ''}]`;
  const context = topic.kind === 'custom' && String(topic.prompt || '').trim()
    ? `\nTopic context: ${String(topic.prompt).trim()}`
    : '';
  return `${head}${context}\n\n`;
}

// Removes the topic header that topicSendPrefix added, so replayed history shows (and hashes)
// the user's own text. A content block that holds only the header becomes ''.
const TOPIC_PREFIX_RE = /^\[Deck topic tab: [^\]\n]*\](?:\nTopic context: [\s\S]*?)?(?:\n\n|$)/;
export function stripTopicPrefix(text) {
  const value = String(text ?? '');
  return value.startsWith('[Deck topic tab: ') ? value.replace(TOPIC_PREFIX_RE, '') : value;
}

// Adds the prefix to message content (plain string or content blocks) without touching
// attachments. `at` is the block index to insert before (after a handoff seed block).
export function withTopicPrefix(content, prefix, at = 0) {
  if (!prefix) return content;
  if (typeof content === 'string') return `${prefix}${content}`;
  if (!Array.isArray(content)) return content;
  const out = content.slice();
  out.splice(Math.min(at, out.length), 0, { type: 'text', text: prefix.trimEnd() });
  return out;
}
