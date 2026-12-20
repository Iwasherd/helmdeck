// Topic tabs wiring: automatic classification after each agent turn, "Sort history", and
// binding a turn that was written from a topic tab to that topic.
import deck from '../../shared/ipc/deck.js';
import { liveRecords } from '../chat/ledger.js';
import { topicsStore, applyTopicsReply, activeTopic } from './topics.svelte.js';
import { classifiableBubbles, collectTurnRefs, bubbleHash } from './topic-helpers.js';

const SETTLE_MS = 300;
const AUTO_LIMIT = 30;
const HISTORY_LIMIT = 150;
const inflight = new Map(); // projectId → promise of the last classification call

export { topicsStore, activeTopic };

// One classification call at a time per project in the renderer; main serializes as well.
function classifyBubbles(projectId, limit) {
  if (typeof deck.classifyTopics !== 'function') return Promise.resolve();
  const items = classifiableBubbles(liveRecords(projectId) || [], limit);
  if (!items.length) return Promise.resolve();
  const run = (inflight.get(projectId) || Promise.resolve())
    .then(() => deck.classifyTopics(projectId, items))
    .then((reply) => applyTopicsReply(projectId, reply))
    .catch((err) => {
      if (topicsStore.projectId === projectId) topicsStore.error = err?.message || String(err);
    });
  inflight.set(projectId, run);
  run.finally(() => { if (inflight.get(projectId) === run) inflight.delete(projectId); });
  return run;
}

export async function sortHistory() {
  const projectId = topicsStore.projectId;
  if (!projectId || topicsStore.busy) return;
  topicsStore.busy = true;
  try {
    await classifyBubbles(projectId, HISTORY_LIMIT);
  } finally {
    topicsStore.busy = false;
  }
}

// The topic a message written right now should be filed under (null on the "All" tab).
export function topicForSend(projectId) {
  if (projectId !== topicsStore.projectId) return null;
  const topic = activeTopic();
  return topic ? { id: topic.id, key: topic.key, title: topic.title, kind: topic.kind, prompt: topic.prompt } : null;
}

// Called when a request from a topic tab reaches the agent: remember the turn's topic and
// file the user's bubble right away.
export function bindTurnToTopic(projectId, topicId, userRecord) {
  if (!projectId || !topicId || !userRecord || typeof deck.addTopicRefs !== 'function') return;
  const current = topicsStore.turns[projectId];
  const startId = current?.topicId === topicId ? current.startId : userRecord.id; // a steer continues the turn
  topicsStore.turns = { ...topicsStore.turns, [projectId]: { topicId, startId } };
  const ref = { ts: userRecord.ts || 0, h: bubbleHash(userRecord), cls: 'user' };
  Promise.resolve(deck.addTopicRefs(projectId, topicId, [ref]))
    .then((reply) => applyTopicsReply(projectId, reply))
    .catch(() => {});
}

async function settleTurn(projectId, binding) {
  try {
    if (binding && typeof deck.addTopicRefs === 'function') {
      const topic = topicsStore.projectId === projectId ? topicsStore.topics.find((t) => t.id === binding.topicId) : null;
      const hashes = new Set((topic?.refs || []).map((ref) => ref.h));
      const refs = collectTurnRefs(liveRecords(projectId) || [], binding.startId, hashes);
      if (refs.length) applyTopicsReply(projectId, await deck.addTopicRefs(projectId, binding.topicId, refs));
    }
  } catch { /* the classifier below still runs */ }
  const live = topicsStore.turns[projectId];
  if (live && live.startId === binding?.startId) {
    const { [projectId]: _done, ...rest } = topicsStore.turns;
    topicsStore.turns = rest;
  }
  await classifyBubbles(projectId, AUTO_LIMIT);
}

function onResult(projectId) {
  const binding = topicsStore.turns[projectId]
    ? { topicId: topicsStore.turns[projectId].topicId, startId: topicsStore.turns[projectId].startId }
    : null;
  // Let the reducer finish the stream bubble and the next queued turn start before reading records.
  setTimeout(() => { void settleTurn(projectId, binding); }, SETTLE_MS);
}

deck.onSessionEvent?.((projectId, event) => {
  if (event?.type === 'result') onResult(projectId);
});
