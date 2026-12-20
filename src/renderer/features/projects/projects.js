// Projects logic. renderProjects fills the reactive projectsStore from the flat state;
// the sidebar island renders it.
import { projectsStore } from './model.svelte.js';
import { state, sessionState } from '../../entities/session/session.js';
import { orderProjects } from '../../entities/project/project.js';
import { activeCount } from '../tasks/tasks.js';

export function renderProjects() {
  projectsStore.activeId = state.activeId;
  const previous = new Map(projectsStore.list.map((item) => [item.id, item]));
  const byId = new Map(state.projects.map((p) => [p.id, p]));
  const next = orderProjects(state.projects).map(({ p, worktree }) => {
    const s = sessionState(p.id);
    const parent = worktree ? byId.get(p.parentId) : null;
    const fields = {
      id: p.id, name: p.name, dir: p.dir, worktree, pinned: !!p.pinned,
      parentName: parent ? parent.name : null,
      busy: s.busy, running: s.running, pending: s.pending,
      queued: s.requestQueue.length,
      activeTasks: activeCount(s.tasks.values()),
      startupStatus: p.startupStatus || null,
      task: p.task || null,
    };
    const item = previous.get(p.id);
    // Keep each row's identity: background events should only invalidate the
    // fields that changed, rather than every row in the sidebar.
    if (item) { Object.assign(item, fields); return item; }
    return fields;
  });
  if (next.length !== projectsStore.list.length || next.some((item, i) => item !== projectsStore.list[i])) {
    projectsStore.list = next;
  }
}
