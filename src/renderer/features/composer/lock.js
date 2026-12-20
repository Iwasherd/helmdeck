// Composer lock: while a system operation runs for a project (engine handoff context transfer
// or context compaction), the composer is disabled and a banner is shown so the user can't
// spam messages into a half-transferred / compacting session. State lives on the session
// (per-project, survives switches) and is mirrored to composerStore.lock for the active project.
import { state, sessionState } from '../../entities/session/session.js';
import { composerStore } from './model.svelte.js';

// Reflect the active project's lock into the reactive store (call on project switch).
export function syncComposerLock() {
  const s = state.activeId ? sessionState(state.activeId) : null;
  composerStore.lock = { active: !!(s && s.locked), label: (s && s.lockLabel) || '' };
  composerStore.sending = !!(s && s.sending);
}

export function setComposerSending(projectId, sending) {
  const s = sessionState(projectId);
  s.sending = !!sending;
  if (projectId === state.activeId) composerStore.sending = !!sending;
}

export function setSessionLock(projectId, label) {
  const s = sessionState(projectId);
  s.locked = true;
  s.lockLabel = label;
  if (projectId === state.activeId) syncComposerLock();
}

export function clearSessionLock(projectId) {
  const s = sessionState(projectId);
  s.locked = false;
  s.lockLabel = '';
  s.handoffPending = false;
  s.compacting = false;
  if (projectId === state.activeId) syncComposerLock();
}

export function isLocked(projectId) {
  return !!(projectId && sessionState(projectId).locked);
}
