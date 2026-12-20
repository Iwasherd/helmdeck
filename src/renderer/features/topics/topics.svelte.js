// Topic tabs state of the ACTIVE project. Topics themselves live in main-process JSON files
// (<userData>/project-topics/<projectId>/); this store mirrors them for the tab strip and the
// chat filter. `turns` maps projectId → { topicId, startId } for a turn written from a topic tab.
import deck from '../../shared/ipc/deck.js';

export const topicsStore = $state({
  projectId: null,
  topics: [],
  active: 'all', // 'all' or a topic id
  busy: false, // "Sort history" in progress
  error: '',
  turns: {},
});

export function refSet(topic) {
  return new Set((topic?.refs || []).map((ref) => ref.h));
}

export function activeTopic() {
  if (topicsStore.active === 'all') return null;
  return topicsStore.topics.find((topic) => topic.id === topicsStore.active) || null;
}

// Applies a main-process reply ({ topics, error? }) when it belongs to the shown project.
export function applyTopicsReply(projectId, reply) {
  if (!reply || topicsStore.projectId !== projectId) return;
  if (Array.isArray(reply.topics)) {
    topicsStore.topics = reply.topics;
    if (topicsStore.active !== 'all' && !reply.topics.some((topic) => topic.id === topicsStore.active)) topicsStore.active = 'all';
  }
  topicsStore.error = reply.error || '';
}

export async function loadTopics(projectId) {
  if (!projectId || typeof deck.listTopics !== 'function') return;
  try {
    applyTopicsReply(projectId, await deck.listTopics(projectId));
  } catch (err) {
    if (topicsStore.projectId === projectId) topicsStore.error = err?.message || String(err);
  }
}

// Project switch: tabs are per project, so start on "All" and reload.
export function switchTopicsProject(projectId) {
  if (topicsStore.projectId === projectId) return;
  topicsStore.projectId = projectId;
  topicsStore.topics = [];
  topicsStore.active = 'all';
  topicsStore.error = '';
  void loadTopics(projectId);
}

export function selectTopicTab(id) {
  topicsStore.active = id;
}

export async function createCustomTopic(title, prompt) {
  const projectId = topicsStore.projectId;
  if (!projectId || typeof deck.createTopic !== 'function') return null;
  const reply = await deck.createTopic(projectId, { title, prompt });
  applyTopicsReply(projectId, reply);
  if (reply?.topic?.id && topicsStore.projectId === projectId) topicsStore.active = reply.topic.id;
  return reply?.topic || null;
}

export async function deleteTopicById(topicId) {
  const projectId = topicsStore.projectId;
  if (!projectId || typeof deck.deleteTopic !== 'function') return;
  applyTopicsReply(projectId, await deck.deleteTopic(projectId, topicId));
}
