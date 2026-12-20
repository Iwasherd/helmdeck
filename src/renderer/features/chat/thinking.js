// "Agent is working" indicator + context gauge sync. Writes the reactive thinking/ctxGauge
// stores; the ThinkingStrip/ContextGauge islands react. setBusy also refreshes the sidebar.
import { state, sessionState } from '../../entities/session/session.js';
import { thinking } from './model.svelte.js';
import { ctxGauge } from '../context/model.svelte.js';
import { effectiveCtxWindow } from '../../lib/context.js';
import { renderProjects } from '../projects/projects.js';
import { clearSessionLock } from '../composer/lock.js';

export function setBusy(projectId, busy) {
  const s = sessionState(projectId);
  if (busy && !s.busy) { s.busyStart = Date.now(); s.activity = 'think'; }
  s.busy = busy;
  // A handoff context-transfer / compaction turn just finished → release the composer lock.
  if (!busy && (s.handoffPending || s.compacting)) clearSessionLock(projectId);
  if (projectId === state.activeId) syncThinking();
  renderProjects();
}

// Sync the "thinking" indicator store with the active session (ThinkingStrip reacts).
export function syncThinking() {
  const s = state.activeId ? sessionState(state.activeId) : null;
  thinking.busy = !!(s && s.busy);
  thinking.activity = (s && s.activity) || 'think';
  thinking.busyStart = (s && s.busyStart) || 0;
}

// Change the current activity and refresh the word immediately (responsive to the task).
export function setActivity(projectId, cat) {
  const s = sessionState(projectId);
  if (s.activity === cat) return;
  s.activity = cat;
  if (projectId === state.activeId && s.busy) syncThinking();
}

// Context ring: ContextGauge island reads ctxGauge and redraws itself.
export function renderContextGauge(s) {
  ctxGauge.used = s?.ctxTokens || 0;
  ctxGauge.win = effectiveCtxWindow(s);
  ctxGauge.model = s?.model || '';
  ctxGauge.visible = true;
}
