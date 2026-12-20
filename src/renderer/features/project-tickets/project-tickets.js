import deck from '../../shared/ipc/deck.js';
import { state } from '../../entities/session/session.js';
import { projectTicketsStore as s } from './model.svelte.js';

let requestId = 0;

// Worktree projects share their parent's tickets and MRs, so lists open for the root project.
export function rootProject(projectId = state.activeId) {
  let project = state.projects.find((item) => item.id === projectId);
  const seen = new Set();
  while (project?.parentId && !seen.has(project.id)) {
    seen.add(project.id);
    const parent = state.projects.find((item) => item.id === project.parentId);
    if (!parent) break;
    project = parent;
  }
  return project || null;
}

export async function openProjectTickets(projectId = state.activeId) {
  const project = rootProject(projectId);
  if (!project) return;
  Object.assign(s, { open: true, projectId: project.id, projectName: project.name, snapshot: null, error: '', filter: 'all', creating: '' });
  await loadProjectTickets();
}

export function closeProjectTickets() {
  requestId += 1;
  s.open = false;
  s.loading = false;
}

export async function loadProjectTickets(refresh = false) {
  const id = ++requestId;
  const projectId = s.projectId;
  s.loading = true;
  s.error = '';
  try {
    const snapshot = await deck.assignedTickets(projectId, { refresh });
    if (id !== requestId) return;
    s.snapshot = snapshot;
  } catch (error) {
    if (id === requestId) s.error = error.message || String(error);
  } finally {
    if (id === requestId) s.loading = false;
  }
}

export async function createTicketWorktree(ticket, create, open) {
  if (s.creating || s.loading || s.snapshot?.worktreeError) return;
  const projectId = s.projectId;
  const id = requestId;
  s.creating = ticket.url;
  s.error = '';
  try {
    // Recheck Git before creating: another window or external tool may have created it.
    const snapshot = await deck.assignedTickets(projectId, { refresh: false });
    if (id !== requestId || !s.open) return;
    s.snapshot = snapshot;
    if (snapshot.worktreeError) throw new Error(snapshot.worktreeError);
    const current = snapshot.tickets.find((item) => item.url === ticket.url);
    if (!current) throw new Error('This ticket is no longer in the project list. Refresh the list.');
    s.open = false;
    if (current.worktrees.length) await open(projectId, current.worktrees[0]);
    else {
      const created = await create(projectId, current);
      if (!created && id === requestId) s.open = true;
    }
  } catch (error) {
    if (id === requestId) { s.open = true; s.error = error.message || String(error); }
  } finally {
    if (id === requestId) s.creating = '';
  }
}
