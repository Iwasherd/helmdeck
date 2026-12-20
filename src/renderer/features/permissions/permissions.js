// Agent permission requests + AskUserQuestion, shown inline as cards in the chat of
// their project. The card buttons / answer UI are drawn by ChatLog; these are the
// handlers it calls. Permission mode (ask / allow-all) is persisted and reflected
// reactively through permStore (the Session-menu perm item reads it).
import deck from '../../shared/ipc/deck.js';
import { sessionState, state } from '../../entities/session/session.js';
import { findRec, touchChat, addNode } from '../chat/ledger.js';
import { renderProjects } from '../projects/projects.js';
import { rec } from '../../lib/chat-log.js';
import { engineLabel, projectEngine } from '../../lib/engines.js';
import { permStore } from './model.svelte.js';

let permMode = localStorage.getItem('deck.permMode') || 'ask';
const pendingCards = new Map(); // requestId -> { projectId, id } (ledger record id)

permStore.allowAll = permMode === 'allow-all';

export function setPermMode(mode) {
  permMode = mode;
  localStorage.setItem('deck.permMode', mode);
  permStore.allowAll = mode === 'allow-all';
}

export function togglePermMode() {
  setPermMode(permMode === 'allow-all' ? 'ask' : 'allow-all');
}

function autoAllow(req) {
  deck.respondPermission(req.requestId, { behavior: 'allow', updatedInput: req.input });
}

function bumpPending(projectId, delta) {
  const s = sessionState(projectId);
  s.pending = Math.max(0, (s.pending || 0) + delta);
  renderProjects();
}

// Close a request card (by requestId): mark the record resolved; ChatLog hides the
// buttons and shows the outcome. projectId/id come from pendingCards.
function resolveCard(requestId, label) {
  const c = pendingCards.get(requestId);
  if (!c) return;
  pendingCards.delete(requestId);
  const r = findRec(c.projectId, c.id);
  if (r) { r.resolved = label; touchChat(c.projectId); }
  bumpPending(c.projectId, -1);
}

// Card handlers (called from ChatLog with the record r).
export function onPermAllow(r) {
  deck.respondPermission(r.requestId, { behavior: 'allow', updatedInput: r.input });
  resolveCard(r.requestId, '✓ Allowed');
}
export function onPermDeny(r) {
  deck.respondPermission(r.requestId, { behavior: 'deny', message: 'User denied the action' });
  resolveCard(r.requestId, '✕ Denied');
}
export function onPermAllowAll(r) {
  setPermMode('allow-all');
  deck.respondPermission(r.requestId, { behavior: 'allow', updatedInput: r.input });
  resolveCard(r.requestId, '✓ Allowed (all on)');
}
export function onQuestionSubmit(r, answers) {
  deck.respondPermission(r.requestId, { behavior: 'allow', updatedInput: { ...r.input, answers } });
  resolveCard(r.requestId, '✓ Answered');
}

// Permission-request card — a record in its project's ledger. Buttons/outcome are
// drawn by ChatLog (onAllow/onDeny/onAllowAll -> onPerm* above).
function addPermissionCard(req) {
  const r = addNode(req.projectId, rec('perm', {
    requestId: req.requestId, toolName: req.toolName, input: req.input,
    decisionReason: req.decisionReason, resolved: null,
  }));
  pendingCards.set(req.requestId, { projectId: req.projectId, id: r.id });
  bumpPending(req.projectId, 1);
}

// Agent question card (AskUserQuestion) — a record; selection/submit handled by ChatLog.
function normalizeQuestions(rawQuestions = []) {
  const source = Array.isArray(rawQuestions) ? rawQuestions : [];
  return source.slice(0, 3).map((q, idx) => {
    const options = Array.isArray(q?.options) ? q.options : [];
    const normalizedOptions = options.slice(0, 3).map((opt, optIdx) => ({
      label: String(opt?.label || `Option ${optIdx + 1}`),
      description: opt?.description ? String(opt.description) : '',
    }));
    return {
      question: String(q?.question || `Question ${idx + 1}`),
      multiSelect: !!q?.multiSelect,
      options: normalizedOptions,
    };
  }).filter((q) => q.question && q.options.length);
}

function addQuestionCard(req) {
  const questions = normalizeQuestions(req.input?.questions || []);
  const project = state.projects.find((p) => p.id === req.projectId);
  const r = addNode(req.projectId, rec('question', {
    requestId: req.requestId, input: req.input, questions,
    engineLabel: engineLabel(projectEngine(project)),
    picks: questions.map((q) => (q.multiSelect ? [] : null)),
    customAnswers: questions.map(() => ''),
    resolved: null,
  }));
  pendingCards.set(req.requestId, { projectId: req.projectId, id: r.id });
  bumpPending(req.projectId, 1);
}

deck.onPermissionRequest((req) => {
  if (req.toolName === 'AskUserQuestion') { addQuestionCard(req); return; }
  if (permMode === 'allow-all') { autoAllow(req); return; }
  addPermissionCard(req);
});

if (deck.onPermissionCancelled) {
  deck.onPermissionCancelled((requestId) => { resolveCard(requestId, 'Cancelled'); });
}

if (deck.onPermissionResolved) {
  deck.onPermissionResolved((requestId, detail) => {
    resolveCard(requestId, detail?.source === 'mobile' ? '✓ Answered on mobile' : '✓ Answered');
  });
}
