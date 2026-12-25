// Composer core: send (text + attachments + @-mentions + pins + KB auto-inject), the
// input auto-grow, attachment/paste pills, and voice dictation. The slash/mention
// autocomplete navigation stays in app.js (it calls insertPrompt/runSlashCommand);
// it imports send + autoGrowInput from here. initComposer() wires DOM after the shell mounts.
import deck from '../../shared/ipc/deck.js';
import { mount, tick } from 'svelte';
import { state, sessionState, activeProject } from '../../entities/session/session.js';
import { addBubble, addCollapsiblePrompt, addInfo } from '../chat/ledger.js';
import { setBusy } from '../chat/thinking.js';
import { mentionMenuStore, composerStore, requestQueueStore } from './model.svelte.js';
import { setComposerSending, setSessionLock } from './lock.js';
import { openAttach } from '../attach/attach.js';
import AttachDialog from '../attach/AttachDialog.svelte';
import { reviewContextText, consumeReviewCtx, ctxFor } from '../review/model.svelte.js';
import { sttLanguage, sttLanguageLabel } from '../preferences/model.svelte.js';
import { screenshotPickerStore } from './model.svelte.js';
import { registerUiActions } from '../shell/ui-actions.js';
import { renderProjects } from '../projects/projects.js';
import { projectEngine } from '../../lib/engines.js';
import { formatCodexStatus } from '../../../shared/codex-status.js';
import { topicForSend, bindTurnToTopic } from '../topics/topics.js';
import { taskForSend } from '../task-board/task-board.svelte.js';
import { topicSendPrefix, withTopicPrefix } from '../topics/topic-helpers.js';

const $ = (id) => document.getElementById(id);

export function autoGrowInput() {
  const el = $('input');
  if (!el) return;
  // Chromium sizes the textarea during its normal layout pass. Resetting the
  // height then reading scrollHeight on every key forced synchronous layout of
  // the neighbouring chat, and competed with streaming updates for the UI thread.
  if (globalThis.CSS?.supports?.('field-sizing', 'content')) {
    if (el.style.height) el.style.height = '';
    return;
  }
  el.style.height = 'auto';
  el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
}

// The single way to set the composer text programmatically — writes the Svelte-bound store
// (composerStore.text, bound to the <textarea>), then restores caret/height after the DOM updates.
// `sel`: a caret index, or [start, end] to select a range. No code should assign $('input').value.
export async function setComposerText(value, sel = null) {
  composerStore.text = value;
  await tick();
  autoGrowInput();
  if (sel == null) return;
  const el = $('input');
  if (!el) return;
  el.focus();
  if (Array.isArray(sel)) el.setSelectionRange(sel[0], sel[1]); else el.setSelectionRange(sel, sel);
}

function requestId() {
  return globalThis.crypto?.randomUUID?.() || `queue_${Date.now()}_${Math.random().toString(16).slice(2)}`;
}

function queueSummary(item, index) {
  return {
    id: item.id,
    position: index + 1,
    text: item.text || '',
    label: item.label || '',
    attachments: item.atts.map((a) => a.name),
    pasteCount: item.pastes.length,
    reviewCount: item.rvCount,
    queuedAt: item.queuedAt,
  };
}

export function syncRequestQueue(projectId = state.activeId) {
  if (!projectId || projectId !== state.activeId) return;
  const s = sessionState(projectId);
  requestQueueStore.items = s.requestQueue.map(queueSummary);
  requestQueueStore.dispatchingId = s.queueDispatchingId;
  if (!requestQueueStore.items.length) requestQueueStore.open = false;
}

function captureRequest(textOverride, opts) {
  const fromComposer = textOverride == null;
  const draftText = fromComposer ? composerStore.text : String(textOverride ?? '');
  const text = draftText.trim();
  const atts = fromComposer ? composerStore.attachments.slice() : [];
  const pastes = fromComposer ? composerStore.pastes.slice() : [];
  const rvText = fromComposer ? reviewContextText() : '';
  const rvCount = fromComposer ? ctxFor().length : 0;
  if (!text && !atts.length && !pastes.length && !rvText) return null;
  return {
    id: requestId(), draftText, text, atts, pastes, rvText, rvCount,
    label: opts.label || '', includeContext: fromComposer,
    reviewConsumed: false, queuedAt: Date.now(),
  };
}

function clearComposerRequest() {
  composerStore.text = '';
  autoGrowInput();
  mentionMenuStore.items = [];
  mentionMenuStore.at = -1;
  mentionMenuStore.open = false;
  composerStore.attachments = [];
  composerStore.pastes = [];
}

function consumeRequestReview(item) {
  if (!item.rvText || item.reviewConsumed) return;
  consumeReviewCtx('local', item.projectId || state.activeId);
  item.reviewConsumed = true;
}

function enqueueRequest(projectId, item, { front = false } = {}) {
  const s = sessionState(projectId);
  item.projectId = projectId;
  if (front) s.requestQueue.unshift(item); else s.requestQueue.push(item);
  consumeRequestReview(item);
  if (projectId === state.activeId) {
    requestQueueStore.open = true;
    syncRequestQueue(projectId);
  }
  renderProjects();
}

function sentText(item) {
  let label = item.text;
  if (item.atts.length) label += `${label ? '\n' : ''}📎 ${item.atts.map((a) => a.name).join(', ')}`;
  if (item.rvText) label = (label ? `${label}\n` : '') + `🔍 ${item.rvCount} review thread${item.rvCount === 1 ? '' : 's'}`;
  return label;
}

function renderSentRequest(projectId, item) {
  if (item.label) {
    addCollapsiblePrompt(projectId, item.label, item.text);
    return null;
  }
  const label = sentText(item);
  const pastes = item.pastes.map((p) => ({ id: p.id, chars: p.chars, lines: p.lines, preview: previewPaste(p.text) }));
  const attachments = item.atts.map((a) => ({
    id: a.path, name: a.name, mediaType: a.mediaType, isImage: a.isImage,
    previewKind: a.previewKind, data: a.previewKind === 'image' ? a.data : '', temp: !!a.temp,
  }));
  return addBubble(projectId, 'user', label, { pastes, attachments });
}

async function prepareRequest(projectId, item) {
  const project = state.projects.find((p) => p.id === projectId);
  const s = sessionState(projectId);
  const mentionBlocks = item.includeContext ? await gatherMentionBlocks(item.text, project) : [];
  const pinResult = item.includeContext ? gatherPinBlocks(project, s) : { blocks: [], ids: [] };
  const kbResult = (item.includeContext && kbAutoInjectOn() && item.text)
    ? await gatherKbAutoInject(item.text, s, projectId)
    : { blocks: [], ids: [] };
  const seed = s.seed;
  let content = item.text;
  const hasExtras = item.atts.length || mentionBlocks.length || pinResult.blocks.length
    || kbResult.blocks.length || item.pastes.length || !!seed || !!item.rvText;
  if (hasExtras) {
    content = [];
    if (seed) content.push({ type: 'text', text: seed });
    if (item.text) content.push({ type: 'text', text: item.text });
    if (item.rvText) content.push({ type: 'text', text: item.rvText });
    for (const p of item.pastes) content.push({ type: 'text', text: `[pasted ${p.chars} chars]\n\`\`\`\n${p.text}\n\`\`\`` });
    for (const a of item.atts) {
      if (a.isImage) {
        content.push({ type: 'image', source: { type: 'base64', media_type: a.mediaType, data: a.data } });
        content.push({ type: 'text', text: `[attached image: ${a.name}; local path: ${a.path}]` });
      } else if (a.mediaType === 'application/pdf' && a.data) {
        content.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: a.data } });
        content.push({ type: 'text', text: `[attached PDF: ${a.name}; local path: ${a.path}]` });
      } else if (a.text) {
        content.push({ type: 'text', text: `<attached_file name="${a.name}" path="${a.path}">\n${a.text}\n</attached_file>` });
      } else {
        content.push({ type: 'text', text: `[attached file: ${a.name}; local path: ${a.path}]` });
      }
    }
    content.push(...pinResult.blocks, ...kbResult.blocks, ...mentionBlocks);
    if (!content.some((c) => c.type === 'text')) content.unshift({ type: 'text', text: '(see attached context)' });
  }
  // Writing from a topic tab: the agent gets a header naming the topic. The chat bubble keeps
  // the user's own text. Slash commands stay untouched so the CLI still recognises them.
  if (item.topic && !item.text.startsWith('/')) {
    content = withTopicPrefix(content, topicSendPrefix(item.topic), seed ? 1 : 0);
  }
  return { content, seed, pinIds: pinResult.ids, kbIds: kbResult.ids };
}

async function deliverRequest(projectId, item, { steer = false } = {}) {
  const s = sessionState(projectId);
  if (!s.running) throw new Error('Session is not running');
  if (s.locked) throw new Error(s.lockLabel || 'Composer is locked');
  const prepared = await prepareRequest(projectId, item);
  // Slash commands stay untouched so the CLI still recognises them.
  const task = item.taskId && !item.text.startsWith('/')
    ? [{ taskId: item.taskId, id: item.id, text: sentText(item) || '[pasted text]' }] : [];
  const result = steer && typeof deck.steerMessage === 'function'
    ? await deck.steerMessage(projectId, prepared.content, ...task)
    : await deck.sendMessage(projectId, prepared.content, ...task);
  if (result === null) throw new Error('The session did not accept the message');
  if (result?.ok === false) throw new Error(result.error || 'The session did not accept the message');
  if (prepared.seed && s.seed === prepared.seed) s.seed = null;
  prepared.pinIds.forEach((id) => s.injectedPins.add(id));
  prepared.kbIds.forEach((id) => s.injectedKb.add(id));
  consumeRequestReview(item);
  const sentRecord = renderSentRequest(projectId, item);
  if (item.topic && sentRecord) bindTurnToTopic(projectId, item.topic.id, sentRecord);
  item.onStatus?.('delivered');
  setBusy(projectId, true);
  if (/^\/compact\b/.test(item.text)) {
    s.compacting = true;
    setSessionLock(projectId, 'Compacting context…');
  }
}

export async function dispatchNextQueued(projectId) {
  const s = sessionState(projectId);
  if (!s.running || s.busy || s.locked || s.queueDispatchingId || !s.requestQueue.length) return false;
  const item = s.requestQueue[0];
  s.queueDispatchingId = item.id;
  syncRequestQueue(projectId);
  try {
    await deliverRequest(projectId, item);
    const index = s.requestQueue.findIndex((queued) => queued.id === item.id);
    if (index >= 0) s.requestQueue.splice(index, 1);
    return true;
  } catch (err) {
    addInfo(projectId, `Queued message failed: ${err?.message || err}`);
    item.onStatus?.('failed', err?.message || String(err));
    return false;
  } finally {
    s.queueDispatchingId = null;
    syncRequestQueue(projectId);
    renderProjects();
  }
}

// Queue a programmatic request (e.g. an MR-monitor task) for any project, active or not; the
// queue delivers it as soon as that project's session is running and idle.
// `onStatus(status, detail)` reports when the item is delivered or fails to send.
export function queueProjectRequest(projectId, text, { label = '', onStatus } = {}) {
  const item = captureRequest(text, { label });
  if (!projectId || !item) return false;
  if (onStatus) item.onStatus = onStatus;
  enqueueRequest(projectId, item);
  void dispatchNextQueued(projectId);
  return true;
}

export async function sendQueuedRequestNow(id, projectId = state.activeId) {
  if (!projectId) return false;
  const s = sessionState(projectId);
  if (s.queueDispatchingId || s.locked) return false;
  const item = s.requestQueue.find((queued) => queued.id === id);
  if (!item) return false;
  s.queueDispatchingId = item.id;
  syncRequestQueue(projectId);
  try {
    await deliverRequest(projectId, item, { steer: s.busy });
    const index = s.requestQueue.findIndex((queued) => queued.id === item.id);
    if (index >= 0) s.requestQueue.splice(index, 1);
    return true;
  } catch (err) {
    addInfo(projectId, `Send now failed: ${err?.message || err}`);
    return false;
  } finally {
    s.queueDispatchingId = null;
    syncRequestQueue(projectId);
    renderProjects();
  }
}

export function removeQueuedRequest(id, projectId = state.activeId) {
  if (!projectId) return;
  const s = sessionState(projectId);
  if (s.queueDispatchingId === id) return;
  const index = s.requestQueue.findIndex((item) => item.id === id);
  if (index >= 0) s.requestQueue.splice(index, 1);
  syncRequestQueue(projectId);
  renderProjects();
}

export function clearQueuedRequests(projectId = state.activeId) {
  if (!projectId) return;
  const s = sessionState(projectId);
  s.requestQueue = s.requestQueue.filter((item) => item.id === s.queueDispatchingId);
  syncRequestQueue(projectId);
  renderProjects();
}

export function moveQueuedRequest(id, delta, projectId = state.activeId) {
  if (!projectId) return;
  const s = sessionState(projectId);
  const from = s.requestQueue.findIndex((item) => item.id === id);
  const to = Math.max(0, Math.min(s.requestQueue.length - 1, from + delta));
  if (from < 0 || from === to || s.queueDispatchingId === id) return;
  const [item] = s.requestQueue.splice(from, 1);
  s.requestQueue.splice(to, 0, item);
  syncRequestQueue(projectId);
}

export async function send(textOverride, opts = {}) {
  if (!state.activeId) return false;
  const projectId = state.activeId;
  const s = sessionState(projectId);
  if (!s.running) {
    addInfo(projectId, 'Session is not ready yet — your message was not cleared.');
    return false;
  }
  if (s.locked || s.sending) return false;
  // Sending ends the dictation of this project and waits for its final text.
  if (textOverride == null && projectId === dictProjectId && (dictActive || dictFinishing)) {
    if (sendAfterDictation) return false;
    sendAfterDictation = true;
    try { await stopDictation(); } finally { sendAfterDictation = false; }
    if (state.activeId !== projectId) {
      addInfo(projectId, 'The dictated message was not sent because you left the project. It is in the draft.');
      return false;
    }
  }
  const item = captureRequest(textOverride, opts);
  if (!item) return false;
  item.projectId = projectId;
  if (textOverride == null || opts.inTask) {
    item.taskId = taskForSend(projectId);
    if (!item.taskId) item.topic = topicForSend(projectId);
  }

  // Read Codex status directly from app-server. This avoids spending a model turn
  // just to inspect context and rate limits.
  if (
    item.text === '/status'
    && projectEngine(activeProject()) === 'codex'
    && !item.atts.length
    && !item.pastes.length
    && !item.rvText
  ) {
    setComposerSending(projectId, true);
    try {
      const status = await deck.codexStatus(projectId);
      const tokenUsage = status.tokenUsage || {
        last: { totalTokens: s.ctxTokens || 0 },
        modelContextWindow: s.ctxWindow || 0,
      };
      addInfo(projectId, formatCodexStatus({
        ...status,
        contextWindow: status.contextWindow || s.ctxWindow || 0,
        tokenUsage,
      }, navigator.language || 'en-GB'));
      clearCapturedRequest(projectId, item, textOverride);
      return true;
    } catch (err) {
      addInfo(projectId, `Codex status failed: ${err?.message || err}`);
      return false;
    } finally {
      setComposerSending(projectId, false);
    }
  }

  if (s.queueDispatchingId || (!opts.immediate && (s.busy || s.requestQueue.length))) {
    enqueueRequest(projectId, item, { front: !!opts.immediate });
    if (textOverride == null) clearComposerRequest();
    if (!s.busy) void dispatchNextQueued(projectId);
    return true;
  }

  s.queueDispatchingId = item.id;
  syncRequestQueue(projectId);
  setComposerSending(projectId, true);
  try {
    await deliverRequest(projectId, item, { steer: !!opts.immediate && s.busy });
    clearCapturedRequest(projectId, item, textOverride);
    return true;
  } catch (err) {
    addBubble(projectId, 'error', `Message was not sent: ${err?.message || err}`);
    return false;
  } finally {
    if (s.queueDispatchingId === item.id) s.queueDispatchingId = null;
    setComposerSending(projectId, false);
    syncRequestQueue(projectId);
    renderProjects();
  }
}

function sameDraftItems(current, sent, key) {
  return current.length === sent.length && current.every((entry, i) => entry?.[key] === sent[i]?.[key]);
}

function clearCapturedRequest(projectId, item, textOverride) {
  if (textOverride != null || state.activeId !== projectId) return;
  const unchanged = composerStore.text === item.draftText
    && sameDraftItems(composerStore.attachments, item.atts, 'path')
    && sameDraftItems(composerStore.pastes, item.pastes, 'id');
  if (unchanged) clearComposerRequest();
}

export function previewPaste(text, max = 1200) {
  const value = String(text || '');
  if (value.length <= max) return value;
  const head = Math.max(400, Math.floor(max * 0.68));
  const tail = Math.max(160, max - head - 80);
  const omitted = value.length - head - tail;
  return `${value.slice(0, head)}\n\n… ${omitted} chars omitted …\n\n${value.slice(-tail)}`;
}

// Pinned files: send only a lightweight hint (paths) once per session; the agent reads
// them with the Read tool when needed. Full content only on explicit @-mention.
function gatherPinBlocks(project, s) {
  const pins = (project?.pinnedContext || []).filter((rel) => !s.injectedPins.has(rel));
  if (!pins.length) return { blocks: [], ids: [] };
  return {
    ids: pins,
    blocks: [{
      type: 'text',
      text: `[Pinned files for this project — read them with the Read tool if relevant to the task: ${pins.join(', ')}]`,
    }],
  };
}

export function kbAutoInjectOn() { return localStorage.getItem('deck.kbAutoInject') !== 'off'; }
async function gatherKbAutoInject(text, s, projectId) {
  let hits = [];
  try {
    hits = await Promise.race([
      deck.kbSearch(text, projectId, 'default', 3),
      new Promise((r) => setTimeout(() => r([]), 5000)),
    ]);
  } catch { hits = []; }
  const blocks = [];
  const ids = [];
  for (const h of hits.slice(0, 2)) {
    if (s.injectedKb.has(h.id)) continue;
    let e = null;
    try { e = await deck.kbGet(h.id); } catch { e = null; }
    if (!e) continue;
    const body = e.body.length > 1500 ? `${e.body.slice(0, 1500)}…` : e.body;
    blocks.push({ type: 'text', text: `[knowledge · ${e.title}]\n${body}` });
    ids.push(h.id);
  }
  return { blocks, ids };
}

async function gatherMentionBlocks(text, project) {
  if (!project || !text.includes('@')) return [];
  const rels = [];
  const re = /(?:^|\s)@([^\s@]+)/g;
  let m;
  while ((m = re.exec(text))) { if (!rels.includes(m[1])) rels.push(m[1]); }
  const blocks = [];
  for (const rel of rels) {
    if (rel.startsWith('kb:')) {
      try {
        const e = await deck.kbGet(rel.slice(3));
        if (e) blocks.push({ type: 'text', text: `[knowledge: ${e.title}]\n${e.body}` });
      } catch { /* no such entry */ }
      continue;
    }
    const abs = rel.startsWith('/') ? rel : `${project.dir}/${rel}`;
    try {
      const res = await deck.readFile(abs);
      const body = typeof res === 'string' ? res : (res && res.content);
      if (typeof body !== 'string') continue;
      const MAX = 120000;
      const truncated = body.length > MAX;
      const shown = truncated ? body.slice(0, MAX) : body;
      blocks.push({ type: 'text', text: `[@${rel}${truncated ? ' — truncated' : ''}]\n\`\`\`\n${shown}\n\`\`\`` });
    } catch { /* not a file — leave the @mention as plain text */ }
  }
  return blocks;
}

// --- Attachments + paste pills (rendered by AttachmentsBar.svelte from composerStore) ---
export function removeAttachment(i) { composerStore.attachments.splice(i, 1); }
export function removePaste(i) { composerStore.pastes.splice(i, 1); }

// Drop carried-over pastes on project switch (attachments persist; pastes don't).
export function clearPastedChunks() { composerStore.pastes = []; }

function addMediaAttachment(att) {
  if (!att || att.error) {
    if (att?.error && state.activeId) addBubble(state.activeId, 'error', `Attachment failed: ${att.error}`);
    return;
  }
  const path = att.path || `memory://${Date.now()}_${Math.random().toString(16).slice(2)}`;
  if (composerStore.attachments.some((a) => a.path === path)) return;
  composerStore.attachments.push({
    path,
    name: att.name || path.split('/').pop() || 'image.png',
    mediaType: att.mediaType || 'application/octet-stream',
    isImage: !!att.isImage,
    previewKind: att.previewKind || (att.isImage ? 'image' : 'binary'),
    data: att.data,
    text: att.text || '',
    size: att.size || 0,
    temp: !!att.temp,
  });
}

async function addAttachmentPath(path) {
  const name = path.split('/').pop();
  const media = deck.readAttachment ? await deck.readAttachment(path) : await deck.readMedia(path);
  addMediaAttachment({ path, name, ...media });
}

export async function addDroppedFiles(fileList) {
  const files = Array.from(fileList || []);
  for (const file of files) {
    try {
      const path = deck.filePath ? deck.filePath(file) : file.path;
      if (path) await addAttachmentPath(path);
    } catch (e) {
      if (state.activeId) addBubble(state.activeId, 'error', `Attachment failed: ${e?.message || e}`);
    }
  }
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error || new Error('Failed to read pasted image'));
    reader.onload = () => {
      const value = String(reader.result || '');
      resolve(value.includes(',') ? value.slice(value.indexOf(',') + 1) : value);
    };
    reader.readAsDataURL(file);
  });
}

async function addClipboardImage(file) {
  const data = await fileToBase64(file);
  addMediaAttachment({
    path: `clipboard://${Date.now()}_${file.name || 'image.png'}`,
    name: file.name || `pasted-image-${new Date().toISOString().replace(/[:.]/g, '-')}.png`,
    mediaType: file.type || 'image/png',
    isImage: true,
    previewKind: 'image',
    data,
    temp: true,
  });
}

export async function captureScreenshotAttachment(opts = 'area') {
  try {
    const media = await deck.captureScreenshot(typeof opts === 'string' ? { mode: opts } : opts);
    if (media?.canceled) return;
    addMediaAttachment(media);
  } catch (e) {
    if (state.activeId) addBubble(state.activeId, 'error', `Screenshot failed: ${e?.message || e}`);
  }
}

async function openScreenshotMenu(anchor) {
  if (!state.activeId) return;
  let loadPreviews = true;
  screenshotPickerStore.open = true;
  screenshotPickerStore.loading = true;
  screenshotPickerStore.previewsLoading = false;
  screenshotPickerStore.error = '';
  try {
    const screens = await deck.captureScreens({ previews: false });
    screenshotPickerStore.screens = Array.isArray(screens) ? screens : [];
    loadPreviews = !screenshotPickerStore.screens.some((screen) => screen.captureBackend === 'macos-native');
  } catch (e) {
    screenshotPickerStore.screens = [];
    screenshotPickerStore.error = e?.message || String(e);
  } finally {
    screenshotPickerStore.loading = false;
  }
  if (!loadPreviews) return;
  setTimeout(async () => {
    if (!screenshotPickerStore.open) return;
    screenshotPickerStore.previewsLoading = true;
    try {
      const screens = await deck.captureScreens({ previews: true });
      if (screenshotPickerStore.open) screenshotPickerStore.screens = Array.isArray(screens) ? screens : [];
    } catch (e) {
      if (screenshotPickerStore.open && !screenshotPickerStore.error) screenshotPickerStore.error = e?.message || String(e);
    } finally {
      screenshotPickerStore.previewsLoading = false;
    }
  }, 120);
}

function handlePaste(e) {
  const files = [...(e.clipboardData?.files || [])].filter((f) => f.type?.startsWith('image/'));
  if (files.length) {
    e.preventDefault();
    Promise.all(files.map((f) => addClipboardImage(f))).catch((err) => {
      if (state.activeId) addBubble(state.activeId, 'error', `Pasted image failed: ${err?.message || err}`);
    });
    return;
  }
  const txt = (e.clipboardData || window.clipboardData)?.getData('text');
  if (!txt) return;
  const lines = txt.split('\n').length;
  if (lines >= 8 || txt.length >= 600) { // big paste -> pill
    e.preventDefault();
    composerStore.pastes.push({ id: `p_${Date.now()}_${composerStore.pastes.length}`, text: txt, lines, chars: txt.length });
  }
}

// --- Voice dictation (PipeWire in main on Linux, Web Audio in renderer on macOS) ---
let dictActive = false;
let dictFinishing = null; // promise: the recording ended, its last text is still on the way
let sendAfterDictation = false;
let dictRendered = ''; // the last text dictation wrote; differs from the composer after a manual edit
let pendingSegments = 0;
let dictBase = '';
let dictParts = new Map(); // id -> { text }
let dictProjectId = null; // the project dictation started in — the transcript stays bound to it
let rendererMic = null;

async function startRendererMic() {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('Microphone capture is unavailable');
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
  });
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) {
    stream.getTracks().forEach((track) => track.stop());
    throw new Error('Web Audio is unavailable');
  }
  const context = new AudioContextClass();
  const source = context.createMediaStreamSource(stream);
  const processor = context.createScriptProcessor(4096, 1, 1);
  const mute = context.createGain();
  mute.gain.value = 0;
  processor.onaudioprocess = (event) => {
    if (!dictActive || rendererMic?.processor !== processor) return;
    const samples = new Float32Array(event.inputBuffer.getChannelData(0));
    deck.dictAudio(samples, context.sampleRate);
  };
  source.connect(processor);
  processor.connect(mute);
  mute.connect(context.destination);
  await context.resume();
  rendererMic = { stream, context, source, processor, mute };
}

async function stopRendererMic() {
  const mic = rendererMic;
  rendererMic = null;
  if (!mic) return;
  mic.processor.onaudioprocess = null;
  try { mic.source.disconnect(); } catch { /* already disconnected */ }
  try { mic.processor.disconnect(); } catch { /* already disconnected */ }
  try { mic.mute.disconnect(); } catch { /* already disconnected */ }
  mic.stream.getTracks().forEach((track) => track.stop());
  try { await mic.context.close(); } catch { /* already closed */ }
}

function showSttStatus(msg) {
  const el = $('stt-status');
  if (msg) { el.textContent = msg; el.hidden = false; }
  else el.hidden = true;
}

function renderDictation() {
  const ids = [...dictParts.keys()].sort((a, b) => a - b);
  const spoken = ids.map((id) => dictParts.get(id).text).filter(Boolean).join(' ');
  const value = dictBase + (dictBase && spoken && !dictBase.endsWith(' ') ? ' ' : '') + spoken;
  // After the recording the user may edit or send the text: late results must not replace that.
  const current = dictProjectId && state.activeId !== dictProjectId ? sessionState(dictProjectId).draft : composerStore.text;
  if (!dictActive && current !== dictRendered) return;
  dictRendered = value;
  // Keep the transcript bound to the project dictation started in: if the user switched away
  // mid-recording, write into that project's saved draft instead of the visible composer.
  if (dictProjectId && state.activeId !== dictProjectId) { sessionState(dictProjectId).draft = value; return; }
  composerStore.text = value;
  tick().then(() => { autoGrowInput(); const el = $('input'); if (el) el.scrollTop = el.scrollHeight; });
}

function updateDictStatus() {
  if (dictActive) {
    showSttStatus(pendingSegments > 0
      ? `🎙 Dictating… (recognizing ${pendingSegments})`
      : '🎙 Dictating. Ctrl+M or click to stop.');
  } else if (pendingSegments > 0) {
    showSttStatus('Finishing the text…');
  } else {
    showSttStatus('');
    if (state.activeId === dictProjectId) $('input').focus();
  }
}

async function startDictation() {
  if (dictActive) return;
  dictBase = composerStore.text ? composerStore.text.replace(/\s+$/, '') : '';
  dictRendered = composerStore.text;
  dictProjectId = state.activeId; // bind this recording to the current project
  dictParts = new Map();
  dictActive = true;
  micBtn().classList.add('recording');
  const lang = sttLanguage();
  showSttStatus(`🎙 Starting (${sttLanguageLabel(lang)})…`);
  try {
    const result = await deck.dictStart(lang);
    if (result?.capture === 'renderer') await startRendererMic();
    updateDictStatus();
  } catch (err) {
    await stopRendererMic();
    await deck.dictStop().catch?.(() => {});
    dictActive = false;
    micBtn().classList.remove('recording');
    showSttStatus(`Mic error: ${err.message}`);
    setTimeout(() => showSttStatus(''), 4000);
  }
}

// Resolves when the text of the recording is final.
async function stopDictation() {
  if (!dictActive) return dictFinishing;
  dictActive = false;
  micBtn().classList.remove('recording');
  const finishing = stopRendererMic().then(() => deck.dictStop());
  dictFinishing = finishing;
  try { await finishing; } finally { if (dictFinishing === finishing) dictFinishing = null; }
  updateDictStatus();
}

function toggleDictation() { if (dictActive) stopDictation(); else startDictation(); }
const micBtn = () => $('mic-btn');

// Wire composer DOM once at boot: attach dialog/button, paste capture, dictation channels.
export function initComposer() {
  mount(AttachDialog, {
    // Mount into a DEDICATED empty div inside .deck-shell (never App's own root element —
    // mounting a second component into an App-controlled node crashes Svelte's render).
    // #attach-mount sits inside .deck-shell so the design tokens (--panel/--accent/…) and
    // the .deck-shell-scoped dialog styles resolve; .deck-shell is position:relative, so
    // the absolute .at-overlay fills it.
    target: document.getElementById('attach-mount') || document.body,
    props: {
      onAttach: async (paths) => {
        for (const path of paths) {
          await addAttachmentPath(path);
        }
      },
    },
  });
  registerUiActions({
    'composer:attach': async () => {
      if (state.activeId) openAttach((activeProject()?.dir) || await deck.homeDir());
    },
    'composer:screenshot': async (e) => {
      if (!state.activeId) return;
      if (e.shiftKey) captureScreenshotAttachment('screen');
      else openScreenshotMenu(e.currentTarget);
    },
    'composer:mic': () => toggleDictation(),
    'composer:paste': (e) => handlePaste(e),
    'composer:global-keydown': (e) => {
      if (e.ctrlKey && !e.shiftKey && !e.altKey && e.code === 'KeyM') { e.preventDefault(); toggleDictation(); }
      if (e.ctrlKey && e.shiftKey && !e.altKey && e.code === 'KeyS') { e.preventDefault(); captureScreenshotAttachment('area'); }
      if (e.ctrlKey && e.altKey && !e.shiftKey && e.code === 'KeyS') { e.preventDefault(); captureScreenshotAttachment('area'); }
    },
  });

  deck.onSttStatus((msg) => showSttStatus(msg));
  deck.onDictInterim(({ id, text }) => {
    if (!dictActive) return;
    if (!dictParts.has(id)) dictParts.set(id, { text: '' });
    dictParts.get(id).text = text;
    renderDictation();
  });
  deck.onDictFinal(({ id, text }) => { dictParts.set(id, { text }); renderDictation(); });
  deck.onDictPending(({ delta }) => { pendingSegments = Math.max(0, pendingSegments + delta); updateDictStatus(); });
  deck.onDictError(({ message }) => { showSttStatus(`Recognition error: ${message}`); setTimeout(() => updateDictStatus(), 5000); });

  deck.onCaptureShortcut?.((payload) => captureScreenshotAttachment(payload?.mode || 'area'));
}
