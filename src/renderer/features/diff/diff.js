// Diff modal (WebStorm-style) with per-block revert. Renders into the DiffModal island;
// diffModalCtx holds context for reload/revert. initDiff() mounts the island at boot.
import deck from '../../shared/ipc/deck.js';
import { mount } from 'svelte';
import { state, activeProject } from '../../entities/session/session.js';
import { parseDiffFile, buildRevertPatch } from '../../lib/diff.js';
import { buildDiffView, diffStat } from '../../lib/diff-view.js';
import { addBubble } from '../chat/ledger.js';
import { openFile, viewerFile, detectLanguage } from '../viewer/viewer.js';
import { refreshChanges, revertFile } from '../git/git.js';
import { diffModal } from './model.svelte.js';
import DiffModal from './DiffModal.svelte';

let diffModalCtx = null; // { project, relPath, change, parsed }

// Highlight code for the diff view (hljs global; falls back to escaped text).
export function hlCode(text, lang) {
  const s = text || '';
  if (s && lang && typeof hljs !== 'undefined' && hljs.getLanguage(lang)) {
    try { return hljs.highlight(s, { language: lang }).value; } catch { /* fallthrough */ }
  }
  return s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
}

export async function openDiffModal(project, changeOrPath, status) {
  const change = typeof changeOrPath === 'string'
    ? { path: changeOrPath, status: status || 'M', letter: status || 'M' }
    : { ...(changeOrPath || {}) };
  const relPath = change.path;
  diffModalCtx = { project, relPath, change, parsed: null };
  Object.assign(diffModal, {
    relPath, status: change.letter || change.status || 'M', add: 0, del: 0, hunks: [], empty: false, loading: true, open: true,
    semanticAvailable: !change.repo, semanticOpen: true, semanticLoading: true, semanticError: '', semanticReview: null, semanticFile: null, semanticEngine: '', semanticKnowledgeSources: [],
    semanticStale: false, semanticStaleReasons: [], semanticStartedAt: Date.now(),
  });
  void reloadSemanticReview();
  await reloadDiffModal();
}

async function reloadSemanticReview(refresh = false) {
  if (!diffModalCtx || !diffModal.semanticAvailable) return;
  const context = diffModalCtx;
  const { project, relPath } = context;
  Object.assign(diffModal, {
    semanticLoading: true,
    semanticError: '',
    semanticReview: null,
    semanticFile: null,
    semanticEngine: '',
    semanticKnowledgeSources: [],
    semanticStale: false,
    semanticStaleReasons: [],
    semanticStartedAt: Date.now(),
  });
  try {
    const result = await deck.semanticDiff(project.id, { refresh });
    if (diffModalCtx !== context || diffModalCtx.relPath !== relPath) return;
    if (result?.phase === 'ready' && result.review) {
      diffModal.semanticReview = result.review;
      diffModal.semanticFile = result.review.files?.find((file) => file.path === relPath) || null;
      diffModal.semanticEngine = result.engine || '';
      diffModal.semanticKnowledgeSources = result.knowledgeSources || [];
      diffModal.semanticStale = !!result.stale;
      diffModal.semanticStaleReasons = result.staleReasons || [];
    } else if (result?.phase === 'error') {
      diffModal.semanticError = result.error || 'Semantic analysis failed';
      diffModal.semanticStale = !!result.stale;
      diffModal.semanticStaleReasons = result.staleReasons || [];
    }
  } catch (error) {
    if (diffModalCtx === context) diffModal.semanticError = String(error?.message || error);
  } finally {
    if (diffModalCtx === context) diffModal.semanticLoading = false;
  }
}

async function reloadDiffModal() {
  if (!diffModalCtx) return;
  const { project, relPath, change } = diffModalCtx;
  const text = await deck.gitDiff(project.dir, relPath, { status: change.status || change.letter, oldPath: change.oldPath || '' });
  if (!diffModalCtx || diffModalCtx.relPath !== relPath) return;
  const parsed = parseDiffFile(text || '');
  diffModalCtx.parsed = parsed;
  const { add, del } = diffStat(parsed);
  diffModal.add = add; diffModal.del = del;
  diffModal.lang = detectLanguage(relPath);
  diffModal.loading = false;
  if (!parsed.hunks.length) { diffModal.empty = true; diffModal.hunks = []; return; }
  diffModal.empty = false;
  diffModal.hunks = buildDiffView(parsed);
}

// Revert one block; keep the rest of the hunk ('+' -> context, '-' dropped).
async function revertBlock(hunkIdx, blockIdx) {
  if (!diffModalCtx?.parsed) return;
  const { project, relPath, parsed } = diffModalCtx;
  const hunk = parsed.hunks[hunkIdx];
  if (!hunk) return;
  const patch = buildRevertPatch(parsed, hunk, blockIdx);
  const res = await deck.gitRevertHunk(project.dir, patch);
  if (res.error) { addBubble(state.activeId, 'error', `Revert failed: ${res.out}`); return; }
  await reloadDiffModal();
  void reloadSemanticReview();
  refreshChanges(activeProject());
  if (viewerFile && viewerFile.path === `${project.dir}/${relPath}`) openFile(viewerFile.path);
  if (diffModal.empty) closeDiffModal();
}

export function closeDiffModal() { diffModal.open = false; diffModalCtx = null; }

export function initDiff() {
  mount(DiffModal, {
    target: document.body,
    props: {
      hl: hlCode,
      onRevertBlock: (hi, bi) => revertBlock(hi, bi),
      onOpen: () => { if (diffModalCtx) { openFile(`${diffModalCtx.project.dir}/${diffModalCtx.relPath}`); closeDiffModal(); } },
      onRevertFile: async () => {
        if (!diffModalCtx) return;
        const { project, relPath } = diffModalCtx;
        await revertFile(project, relPath);
        closeDiffModal();
      },
      onRefreshSemantic: () => reloadSemanticReview(true),
    },
  });
}
