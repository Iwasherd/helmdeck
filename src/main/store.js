// Persistent project store (~/.config/helmdeck/projects.json).
// Loaded once into memory, read without fs, and written back asynchronously + debounced
// so the main event loop never blocks on disk (a hang here would stall every session).
// flushStore() writes pending changes synchronously on quit.
import { app } from 'electron';
import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  applyCodexPreferences,
  codexPreferencePatch,
  completeCodexPreferences,
  normalizeCodexPreferenceStore,
} from '../shared/codex-preferences.js';
import { isInternalCodexAuthRecord } from '../shared/mcp-auth.js';

const dataDir = () => app.getPath('userData');
const filePath = () => join(dataDir(), 'projects.json');
const traceFile = () => join(dataDir(), 'trace-cache.json');
const chatDir = () => join(dataDir(), 'project-chats');
const chatFile = (projectId) => join(chatDir(), `${projectId}.json`);

// In-memory caches (loaded lazily on first access).
let store = null;
let trace = null;
const chatCache = new Map();

const STORE_WRITE_DEBOUNCE_MS = 1200;
const MAX_STORED_TEXT_CHARS = 128 * 1024;
const MAX_STORED_TOOL_RESULT_CHARS = 64 * 1024;

function clipStoredText(value, maxChars) {
  const text = String(value || '');
  if (text.length <= maxChars) return { text, clipped: false };
  return {
    text: `${text.slice(0, maxChars)}\n\n[Deck clipped ${text.length - maxChars} chars from persisted chat history]`,
    clipped: true,
  };
}

function normalizeChatRecords(records = []) {
  let changed = 0;
  const normalized = [];
  for (const record of Array.isArray(records) ? records : []) {
    if (isInternalCodexAuthRecord(record)) {
      changed += 1;
      continue;
    }
    if (!record || typeof record !== 'object') continue;
    if (record.kind === 'tool' && typeof record.resultText === 'string') {
      const next = clipStoredText(record.resultText, MAX_STORED_TOOL_RESULT_CHARS);
      if (next.clipped) { record.resultText = next.text; changed += 1; }
    } else if (record.kind === 'bubble' && typeof record.text === 'string') {
      const next = clipStoredText(record.text, MAX_STORED_TEXT_CHARS);
      if (next.clipped) { record.text = next.text; changed += 1; }
    } else if (record.kind === 'prompt' && typeof record.fullText === 'string') {
      const next = clipStoredText(record.fullText, MAX_STORED_TEXT_CHARS);
      if (next.clipped) { record.fullText = next.text; changed += 1; }
    }
    normalized.push(record);
  }
  return { records: normalized, changed };
}

function writeChatSync(projectId, records) {
  mkdirSync(chatDir(), { recursive: true });
  writeFileSync(chatFile(projectId), JSON.stringify({ records }));
}

function readChatRecords(projectId) {
  if (chatCache.has(projectId)) return chatCache.get(projectId);
  try {
    const parsed = JSON.parse(readFileSync(chatFile(projectId), 'utf8'));
    const { records, changed } = normalizeChatRecords(Array.isArray(parsed) ? parsed : parsed.records);
    chatCache.set(projectId, records);
    if (changed) scheduleChat(projectId);
    return records;
  } catch {
    chatCache.set(projectId, []);
    return [];
  }
}

function normalizeStore(data) {
  let changed = 0;
  for (const project of data?.projects || []) {
    if (Array.isArray(project.chatRecords)) {
      const normalized = normalizeChatRecords(project.chatRecords);
      chatCache.set(project.id, normalized.records);
      writeChatSync(project.id, normalized.records);
      delete project.chatRecords;
      changed += 1 + normalized.changed;
    }
  }
  changed += normalizeCodexPreferenceStore(data);
  return changed;
}

function ensureStore() {
  if (store) return store;
  try { store = JSON.parse(readFileSync(filePath(), 'utf8')); }
  catch { store = { projects: [] }; }
  if (!store || typeof store !== 'object' || Array.isArray(store)) store = { projects: [] };
  const normalized = normalizeStore(store);
  if (normalized) scheduleStore();
  return store;
}
function ensureTrace() {
  if (trace) return trace;
  try { trace = JSON.parse(readFileSync(traceFile(), 'utf8')); }
  catch { trace = { scans: {}, reports: {} }; }
  return trace;
}

// Debounced async writers (coalesce bursts; flushStore() forces a sync write on quit).
let storeTimer = null;
let traceTimer = null;
const chatTimers = new Map();
let storeDirty = false;
let traceDirty = false;
const chatDirty = new Set();

function serializeStore() {
  const start = Date.now();
  const body = JSON.stringify(store);
  const ms = Date.now() - start;
  if (ms > 250) {
    console.log('[perf][store-stringify]', JSON.stringify({
      ms,
      bytes: Buffer.byteLength(body),
      projects: Array.isArray(store?.projects) ? store.projects.length : 0,
    }));
  }
  return body;
}

function scheduleStore() {
  storeDirty = true;
  if (storeTimer) return;
  storeTimer = setTimeout(async () => {
    storeTimer = null;
    const dirty = storeDirty; storeDirty = false;
    if (!dirty || !store) return;
    try { await mkdir(dataDir(), { recursive: true }); await writeFile(filePath(), serializeStore()); }
    catch (e) { console.error('[store] write failed:', e?.message || e); storeDirty = true; }
  }, STORE_WRITE_DEBOUNCE_MS);
}
function scheduleChat(projectId) {
  if (!projectId) return;
  chatDirty.add(projectId);
  if (chatTimers.has(projectId)) return;
  chatTimers.set(projectId, setTimeout(async () => {
    chatTimers.delete(projectId);
    if (!chatDirty.has(projectId)) return;
    chatDirty.delete(projectId);
    const records = chatCache.get(projectId) || [];
    try {
      await mkdir(chatDir(), { recursive: true });
      await writeFile(chatFile(projectId), JSON.stringify({ records }));
    } catch (e) {
      console.error('[chat-store] write failed:', e?.message || e);
      chatDirty.add(projectId);
    }
  }, STORE_WRITE_DEBOUNCE_MS));
}
function scheduleTrace() {
  traceDirty = true;
  if (traceTimer) return;
  traceTimer = setTimeout(async () => {
    traceTimer = null;
    const dirty = traceDirty; traceDirty = false;
    if (!dirty || !trace) return;
    try { await mkdir(dataDir(), { recursive: true }); await writeFile(traceFile(), JSON.stringify(trace)); }
    catch (e) { console.error('[trace] write failed:', e?.message || e); traceDirty = true; }
  }, 150);
}

// Flush any pending writes synchronously. Call on app quit / termination signals.
export function flushStore() {
  try {
    if (storeDirty && store) { mkdirSync(dataDir(), { recursive: true }); writeFileSync(filePath(), serializeStore()); storeDirty = false; }
    if (traceDirty && trace) { mkdirSync(dataDir(), { recursive: true }); writeFileSync(traceFile(), JSON.stringify(trace)); traceDirty = false; }
    for (const projectId of chatDirty) {
      writeChatSync(projectId, chatCache.get(projectId) || []);
    }
    chatDirty.clear();
  } catch (e) { console.error('[store] flush failed:', e?.message || e); }
}

export function listProjects() {
  return ensureStore().projects;
}

export function getProject(id) {
  const project = ensureStore().projects.find((p) => p.id === id);
  if (!project) return null;
  return { ...project, chatRecords: readChatRecords(id) };
}

export function getProjectChatRecords(id) {
  return readChatRecords(id);
}

// Root project for KB scope: a worktree inherits the parent's base, so the whole base is
// shared per repository, regardless of branch/worktree.
export function rootProjectId(id) {
  const byId = new Map(ensureStore().projects.map((p) => [p.id, p]));
  let cur = byId.get(id);
  const seen = new Set();
  while (cur && cur.parentId && byId.has(cur.parentId) && !seen.has(cur.id)) {
    seen.add(cur.id);
    cur = byId.get(cur.parentId);
  }
  return cur ? cur.id : id;
}

export function addProject(dir, name) {
  const data = ensureStore();
  const existing = data.projects.find((p) => p.dir === dir);
  if (existing) return existing;
  const project = {
    id: randomUUID(),
    name: name || dir.split('/').pop(),
    dir,
    lastSessionId: null,
    engine: 'codex', // active agent engine: 'claude' | 'codex'
    lastCodexThreadId: null, // resume id for the codex app-server thread (parallel to lastSessionId)
    pinned: false,
    excludes: [], // relative paths hidden from the file tree
    ...completeCodexPreferences(data.codexDefaults),
  };
  data.projects.push(project);
  scheduleStore();
  return project;
}

export function updateProject(id, patch) {
  const data = ensureStore();
  const project = data.projects.find((p) => p.id === id);
  if (!project) return null;
  let metadataChanged = false;
  if ('chatRecords' in patch) {
    const normalized = normalizeChatRecords(patch.chatRecords);
    chatCache.set(id, normalized.records);
    scheduleChat(id);
    if ('chatRecords' in project) {
      delete project.chatRecords;
      metadataChanged = true;
    }
  }
  // only safe fields
  for (const key of ['pinned', 'excludes', 'name', 'worktreesDir', 'parentId', 'lastModel', 'pinnedContext', 'agentId', 'openTabs', 'activeTab', 'model', 'engine', 'lastCodexThreadId', 'codexToolSignature', 'grokModel', 'googleModel', 'lastGrokSessionId', 'lastGoogleSessionId', 'worktree', 'restrictedToolPrefix']) {
    if (key in patch) {
      project[key] = patch[key];
      metadataChanged = true;
    }
  }
  const codexPatch = codexPreferencePatch(patch);
  if (Object.keys(codexPatch).length) {
    if (project.engine !== 'claude') {
      data.codexDefaults = { ...completeCodexPreferences(data.codexDefaults), ...codexPatch };
      applyCodexPreferences(data.projects, codexPatch);
    } else {
      Object.assign(project, codexPatch);
    }
    metadataChanged = true;
  } else if ('engine' in patch && project.engine !== 'claude') {
    applyCodexPreferences([project], completeCodexPreferences(data.codexDefaults));
    metadataChanged = true;
  }
  if (metadataChanged) scheduleStore();
  return project;
}

export function removeProject(id) {
  const data = ensureStore();
  data.projects = data.projects.filter((p) => p.id !== id);
  chatCache.delete(id);
  chatDirty.delete(id);
  clearTimeout(chatTimers.get(id));
  chatTimers.delete(id);
  try { rmSync(chatFile(id), { force: true }); } catch { /* best effort */ }
  scheduleStore();
}

// Who writes dictated text: OpenAI on the ChatGPT subscription, the Whisper service, or both.
const DICTATION_ENGINES = ['openai', 'both', 'whisper'];

export function getDictationEngine() {
  const engine = ensureStore().dictationEngine;
  return DICTATION_ENGINES.includes(engine) ? engine : 'openai';
}

export function setDictationEngine(engine) {
  ensureStore().dictationEngine = engine;
  scheduleStore();
  return getDictationEngine();
}

export function getWindowBounds() {
  return ensureStore().windowBounds || null;
}

export function setWindowBounds(bounds) {
  ensureStore().windowBounds = bounds;
  scheduleStore();
}

export function getLastOpened() {
  return ensureStore().lastOpenedProjectId || null;
}

export function setLastOpened(id) {
  ensureStore().lastOpenedProjectId = id;
  scheduleStore();
}

// --- Prompt library (global) ---
export function getPrompts() {
  return ensureStore().prompts || [];
}

export function savePrompts(prompts) {
  const data = ensureStore();
  data.prompts = Array.isArray(prompts) ? prompts : [];
  scheduleStore();
  return data.prompts;
}

// --- Trace cache (on disk, separate file) ---
export function loadTraceCache() {
  return ensureTrace();
}
export function saveTraceCache(obj) {
  trace = obj || { scans: {}, reports: {} };
  scheduleTrace();
}

// --- Agent library (system-prompt personas) ---
export function getAgents() {
  return ensureStore().agents || [];
}

export function saveAgents(agents) {
  const data = ensureStore();
  data.agents = Array.isArray(agents) ? agents : [];
  scheduleStore();
  return data.agents;
}

export function setLastSession(id, sessionId) {
  const data = ensureStore();
  const project = data.projects.find((p) => p.id === id);
  if (project) {
    project.lastSessionId = sessionId;
    scheduleStore();
  }
}

// Persist the codex app-server thread id for a project (used to resume the codex session).
export function setLastCodexThread(id, threadId, toolSignature = null) {
  const data = ensureStore();
  const project = data.projects.find((p) => p.id === id);
  if (project) {
    project.lastCodexThreadId = threadId;
    if (toolSignature) project.codexToolSignature = toolSignature;
    scheduleStore();
  }
}
