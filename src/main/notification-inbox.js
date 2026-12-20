import { randomUUID } from 'node:crypto';

export function createNotificationInbox({ load, save, publish, limit = 300 }) {
  let state;
  function snapshot() {
    if (!state) {
      const stored = load();
      state = { revision: stored?.revision || 0, items: Array.isArray(stored?.items) ? stored.items.slice(0, limit) : [] };
    }
    return structuredClone(state);
  }
  function commit(items) {
    const next = { revision: snapshot().revision + 1, items: items.slice(0, limit) };
    save(next);
    state = next;
    publish(snapshot());
    return snapshot();
  }
  return {
    snapshot,
    append(project, events) {
      const items = events.map((message) => ({
        id: randomUUID(), projectId: project.id, projectName: project.name,
        dir: project.dir, message, createdAt: Date.now(), readAt: null,
      }));
      if (items.length) commit([...items, ...snapshot().items]);
      return items;
    },
    markRead(id = null) {
      return commit(snapshot().items.map((item) => (!id || item.id === id) && !item.readAt
        ? { ...item, readAt: Date.now() } : item));
    },
    clearRead() { return commit(snapshot().items.filter((item) => !item.readAt)); },
  };
}
