import { app, BrowserWindow, ipcMain, dialog, screen, shell, protocol, net, desktopCapturer, nativeImage, globalShortcut, powerMonitor, Notification } from 'electron';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join, basename, extname, resolve, sep } from 'node:path';
import { readdirSync, statSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { getSessionMessages } from '@anthropic-ai/claude-agent-sdk';
import { freemem, homedir, hostname, loadavg, tmpdir, totalmem } from 'node:os';
import { execFile, spawn } from 'node:child_process';
import { existsSync, rmSync, mkdirSync, renameSync } from 'node:fs';
import { promisify } from 'node:util';
import { createHash, randomUUID } from 'node:crypto';

const exec = promisify(execFile);
import {
  listProjects, getProject, getProjectChatRecords, addProject, updateProject, removeProject, getLastOpened, setLastOpened,
  getWindowBounds, setWindowBounds, getPrompts, savePrompts, getAgents, saveAgents,
  loadTraceCache, saveTraceCache, rootProjectId, flushStore, setLastCodexThread,
  getDictationEngine, setDictationEngine,
} from './store.js';
import { SessionManager, semanticReviewToolPermission, taskMetadataToolPermission, ticketStartToolPermission } from './sessions.js';
import { CodexManager, semanticReviewApprovalBehavior, taskMetadataApprovalBehavior } from './codex.js';
import { buildCodexDynamicTools } from './codex-tools.js';
import { TerminalManager } from './terminals.js';
import { prepareProjectQa } from './project-qa.js';
import { DebugManager } from './debug-manager.js';
import { DebugToolchain } from './debug-toolchain.js';
import { RemoteManager } from './remote-manager.js';
import { RemoteRelayClient } from './remote-relay-client.js';
import { RemoteLocalRelay } from './remote-local-relay.js';
import { forwardToExtensions, extensionRoots, loadExtensions } from './extensions.js';
import { normalizeRemoteQuestionAnswers, normalizeRemoteQuestionRequest } from './remote-questions.js';
import {
  appendStoredFilesToPrompt,
  prepareRemoteAttachments,
  reduceRemoteAgentState,
  remoteCreateGitWorktree,
  remoteCreateProjectDirectory,
  remoteExistingProjectDirectory,
  remoteGitDiff,
  remoteGitStatus,
  remoteListDirectories,
  remoteListDirectory,
  remoteReadFile,
  remoteReadFileChunk,
  remoteStoreUploadChunk,
  remoteWorktreeOptions,
  remoteWorktreeProvisionPrompt,
} from './remote-api.js';
import { groupByCheckout, workspaceChanges, workspaceFileDiff } from './git-workspace.js';
import { worktreeMeta, inspectWorktreeRules } from './worktree.js';
import { createForgeMcp } from './forge-mcp.js';
import {
  getReview, getBranchReviewActivity, postReply, resolveThread, reviewHost, validateToken, listBranches, createPR, updatePR,
  branchStatus, fetchOrigin, pushOriginBranch, listPipelineDefinitions, listPipelines, getPipeline,
  runPipeline, retryPipeline, cancelPipeline, listPipelineJobs, getPipelineJobLog,
  listPipelineArtifacts, downloadPipelineArtifact, listMergeRequests, getMergeRequest, rerequestReview,
} from './forge.js';
import { setToken, removeToken } from './forge-auth.js';
import { claudeModels } from './claude-models.js';
import { createRemoteModelHandlers } from './remote-models.js';
import { claudeUsageStatus } from './claude-auth.js';
import { agentRuntimesStatus, installAgentRuntime, updateAgentRuntime } from './agent-updates.js';
import { createAcpEngines, createGrokLimits } from './acp.js';
import { createIntegrations } from './integrations.js';
import { DictationManager } from './dictation.js';
import { createBrowserMcp } from './browser.js';
import { createKbMcp } from './kb-mcp.js';
import { createDebugMcp } from './debug-mcp.js';
import { session as electronSession } from 'electron';
import { createSecureGateway } from './secure-gateway-mcp.js';
import { Classifier } from './classifier.js';
import { TopicClassifier } from './topic-classifier.js';
import { createTopicStore } from './topic-store.js';
import { createTaskBoard } from './task-board.js';
import { kbAll, kbVisible, kbGet, kbSave, kbPatch, kbRemove, kbSearch, kbCollections, kbGraph, kbClusters, kbWarm, kbAnonymize } from './kb.js';
import { ensureService, transcribe, stopService, sttStatus, watchExistingService, isLocalSttUrl } from './stt.js';
import { RemoteDictationStreams } from './remote-dictation.js';
import { createCodexTranscriber } from './codex-stt.js';
import { createLiveTranscriber } from './live-stt.js';
import { openSpeechPeer } from './speech-peer.js';
import {
  acknowledgeRemoteEvents,
  appendRemoteEvent,
  deleteCache,
  getCache,
  initLocalDb,
  remoteEventHead,
  remoteEventsAfter,
  reviewCacheKey,
  setCache,
} from './local-db.js';
import { codexPreferencePatch } from '../shared/codex-preferences.js';
import { ACP_ENGINES, engineLabel, engineModelKey, isEngine, projectEngine } from '../shared/engines.js';
import { buildHandoffTranscript } from '../shared/handoff.js';
import { macAreaCaptureArgs, macDisplayNumber, macScreenCaptureArgs, nativeCaptureCanceled } from './screenshot.js';
import { MAX_ATTACHMENT_SIZE, readAttachmentPayload, readFilePayload } from './file-preview.js';
import { AsyncVariantCache } from './async-variant-cache.js';
import { buildRebaseConflictPrompt, createStartupSyncGuard, scanProjectsStartup } from './project-startup-scan.js';
import { createWorktreeMonitor } from './worktree-monitor.js';
import { createMonitorActivity } from './monitor-activity.js';
import { createNotificationInbox } from './notification-inbox.js';
import { projectTaskDue, readProjectTask, readReviewTask } from './project-task-metadata.js';
import { buildTicketAnalysisPrompt, buildTicketStartPrompt, createProjectTicketsService, createStaleTicketsRefresher, parseTicketStartResult } from './project-tickets.js';
import {
  generateSemanticReview,
  reuseCachedSemanticReview,
  semanticDiffSnapshot,
  semanticForgeReviewSnapshot,
  semanticTaskRevision,
} from './semantic-diff-review.js';
import { UsageStore } from './usage-store.js';
import { UsageTracker } from './usage-accounting.js';
import {
  briefingCodeEvidence, briefingCodeExcerpts, briefingKey, briefingLanguage, briefingPaths, briefingSessionContext, briefingVariant, buildBriefingPrompt, parseBriefingOutput,
  openBriefingVideo, readBriefing, renderBriefingVideo, saveBriefing, stageBriefingVideo,
} from './branch-briefing.js';
import { localBranchReviewSource } from './branch-briefing-source.js';
import { loadUsageLimits } from './usage-limits.js';
import { resolveUserData } from './user-data.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

// Resolve the profile before anything reads userData (the single-instance lock lives there too).
{
  const profile = resolveUserData({
    appData: app.getPath('appData'),
    userData: app.getPath('userData'),
    log: (...args) => console.log(...args),
  });
  if (profile.path !== app.getPath('userData')) app.setPath('userData', profile.path);
}

// Vite build of the renderer. In dev we load the dev server (VITE_DEV=http://localhost:5173),
// in prod — the built bundle from dist/renderer via a custom app:// protocol
// (file:// breaks absolute /vendor and /assets paths; app:// behaves like http).
const VITE_DEV = process.env.VITE_DEV || '';
const RENDERER_DIST = join(__dirname, '../../dist/renderer');
let localDbReady = false;
let usageStore = null;
let usageTracker = null;
function ensureLocalDb() {
  if (!localDbReady) {
    const database = initLocalDb(app.getPath('userData'));
    usageStore = new UsageStore(database);
    usageTracker = new UsageTracker({
      store: usageStore,
      projectInfo: (projectId) => {
        const project = listProjects().find((item) => item.id === projectId);
        const engine = projectEngine(project);
        return { engine, model: project?.[engineModelKey(engine)] || project?.lastModel || '' };
      },
      onUpdate: (projectId, payload) => win?.webContents.send('usage:updated', projectId, sanitize(payload)),
    });
    localDbReady = true;
  }
}
// the privileged scheme must be declared BEFORE app.ready
protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

// One Helmdeck per profile. A second instance (for example the dock icon while the login
// service already runs Helmdeck) shares the same store and cannot register the global
// capture shortcuts: X11 then delivers Ctrl+Shift+S to the other, possibly hidden,
// window, so screenshots never reach the composer the user is looking at.
// app.exit() stops this process at once, before any window, server or store write.
if (!app.requestSingleInstanceLock()) {
  console.log('[deck] another Helmdeck instance is already running; focusing it and exiting');
  app.exit(0);
}
app.on('second-instance', () => {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
});

// GPU mode via env DECK_GPU — to find one that avoids the black screen:
//   off       — fully software (disableHardwareAcceleration)
//   nocomp    — GPU raster, software compositing (--disable-gpu-compositing)
//   inprocess — GPU in the main process (--in-process-gpu)
//   desktop   — native GL (--use-gl=desktop)
//   (empty/default) — normal hardware acceleration
const gpuMode = process.env.DECK_GPU || 'default';
if (gpuMode === 'off') app.disableHardwareAcceleration();
else if (gpuMode === 'nocomp') app.commandLine.appendSwitch('disable-gpu-compositing');
else if (gpuMode === 'inprocess') app.commandLine.appendSwitch('in-process-gpu');
else if (gpuMode === 'desktop') app.commandLine.appendSwitch('use-gl', 'desktop');
console.log('[deck] GPU mode =', gpuMode);

const monitorEvents = [];
const activeOps = new Map();
const MONITOR_MAX_EVENTS = 300;
let monitorSeq = 0;
let processSnapshotInFlight = false;

function monitorPath() {
  try {
    const dir = app.getPath('userData');
    mkdirSync(dir, { recursive: true });
    return join(dir, 'runtime-diagnostics.jsonl');
  } catch {
    return null;
  }
}

function monitorSafe(payload) {
  try { return JSON.parse(JSON.stringify(payload)); }
  catch { return { unserializable: String(payload) }; }
}

function activeOpsSnapshot() {
  const now = Date.now();
  return [...activeOps.values()].map((op) => ({
    id: op.id,
    name: op.name,
    ageMs: now - op.startedAt,
    meta: op.meta,
  }));
}

function monitorEvent(type, payload = {}) {
  const event = {
    ts: new Date().toISOString(),
    t: Date.now(),
    type,
    pid: process.pid,
    payload: monitorSafe(payload),
    activeOps: activeOpsSnapshot(),
  };
  monitorEvents.push(event);
  if (monitorEvents.length > MONITOR_MAX_EVENTS) monitorEvents.shift();
  console.log('[monitor]', JSON.stringify(event));
  const file = monitorPath();
  if (file) {
    try { appendFileSync(file, JSON.stringify(event) + '\n'); } catch { /* best effort */ }
  }
  return event;
}

function beginOp(name, meta = {}) {
  const id = `${name}-${++monitorSeq}`;
  activeOps.set(id, { id, name, meta: monitorSafe(meta), startedAt: Date.now() });
  monitorEvent('op:start', { id, name, meta });
  return {
    id,
    end(extra = {}) {
      const op = activeOps.get(id);
      activeOps.delete(id);
      monitorEvent('op:end', { id, name, durationMs: op ? Date.now() - op.startedAt : null, ...extra });
    },
    fail(err, extra = {}) {
      const op = activeOps.get(id);
      activeOps.delete(id);
      monitorEvent('op:error', { id, name, durationMs: op ? Date.now() - op.startedAt : null, error: err?.message || String(err), ...extra });
    },
  };
}

async function captureProcessSnapshot(reason) {
  if (processSnapshotInFlight) return;
  processSnapshotInFlight = true;
  try {
    const { stdout } = await exec('ps', ['-eo', 'pid,ppid,stat,pcpu,pmem,rss,comm,args']);
    const rows = stdout.split('\n').slice(1).map((line) => line.trim()).filter(Boolean);
    const own = rows
      .filter((line) => line.includes('helmdeck') || line.includes(String(process.pid)))
      .slice(0, 80);
    monitorEvent('process:snapshot', { reason, rows: own });
  } catch (err) {
    monitorEvent('process:snapshot:error', { reason, error: err?.message || String(err) });
  } finally {
    processSnapshotInFlight = false;
  }
}

let mainResourceDiagnosticsStarted = false;
function mb(value) {
  return Math.round(Number(value || 0) / 1024 / 1024);
}

function startMainResourceDiagnostics() {
  if (mainResourceDiagnosticsStarted) return;
  mainResourceDiagnosticsStarted = true;
  let last = Date.now();
  const timer = setInterval(() => {
    const now = Date.now();
    const drift = now - last - 1000;
    last = now;
    if (drift < 1000) return;
    const mem = process.memoryUsage();
    const usage = process.resourceUsage?.() || {};
    const payload = {
      driftMs: Math.round(drift),
      rssMB: mb(mem.rss),
      heapUsedMB: mb(mem.heapUsed),
      heapTotalMB: mb(mem.heapTotal),
      externalMB: mb(mem.external),
      fsRead: usage.fsRead,
      fsWrite: usage.fsWrite,
      involuntaryCtx: usage.involuntaryContextSwitches,
      voluntaryCtx: usage.voluntaryContextSwitches,
      freeMemMB: mb(freemem()),
      totalMemMB: mb(totalmem()),
      load: loadavg().map((n) => Math.round(n * 100) / 100),
    };
    console.log('[perf][main-stall]', JSON.stringify(payload));
    monitorEvent('perf:main-stall', payload);
    captureProcessSnapshot('main-stall');
  }, 1000);
  timer.unref?.();
}
startMainResourceDiagnostics();

// Diagnostics for child process crashes (GPU/utility/renderer) — into the launch log.
// A black screen of the whole window is almost always a GPU process/compositing crash.
app.on('child-process-gone', (_e, details) => {
  console.log('[child-process-gone]', JSON.stringify(details));
  monitorEvent('electron:child-process-gone', details);
  captureProcessSnapshot('child-process-gone');
});
app.on('gpu-process-crashed', (_e, killed) => {
  console.log('[gpu-process-crashed] killed=', killed);
  monitorEvent('electron:gpu-process-crashed', { killed });
  captureProcessSnapshot('gpu-process-crashed');
});

// webContents of the embedded browser — for a screenshot via CDP in main (without crashing the renderer)
let browserWebContents = null;

// Embedded browser diagnostics: write webview crashes/errors to the launch log
app.on('web-contents-created', (_e, contents) => {
  if (contents.getType && contents.getType() === 'webview') {
    browserWebContents = contents;
    contents.on('destroyed', () => { if (browserWebContents === contents) browserWebContents = null; });
    contents.on('before-input-event', (e, input) => {
      if (isCaptureShortcut(input)) {
        e.preventDefault();
        sendCaptureShortcut('area');
      }
    });
    contents.on('render-process-gone', (__e, d) => {
      console.log('[webview] render-process-gone', JSON.stringify(d));
      monitorEvent('webview:render-process-gone', d);
      captureProcessSnapshot('webview-render-process-gone');
    });
    contents.on('unresponsive', () => {
      console.log('[webview] unresponsive');
      monitorEvent('webview:unresponsive');
      captureProcessSnapshot('webview-unresponsive');
    });
    contents.on('did-fail-load', (__e, code, desc, url) => {
      if (code !== -3) console.log('[webview] did-fail-load', code, desc, url);
    });
    contents.on('console-message', (__e, level, message, line, src) => {
      if (level >= 2) console.log('[webview console]', message, `(${src}:${line})`);
    });
  }
});

// The host page is the only trusted page. It may not navigate away or open windows, and the
// embedded browser <webview> always gets a sandboxed, Node-free renderer without a preload.
const HOST_ORIGIN = VITE_DEV ? new URL(VITE_DEV).origin : 'app://local';
const BROWSER_PARTITION = 'persist:deck-browser';

function isWebUrl(url) {
  return /^https?:\/\//i.test(String(url || ''));
}

function hardenHostWindow(contents) {
  contents.setWindowOpenHandler(({ url }) => {
    if (isWebUrl(url)) shell.openExternal(url).catch(() => {});
    return { action: 'deny' };
  });
  contents.on('will-navigate', (e, url) => {
    let origin = '';
    try { origin = new URL(url).origin; } catch { /* invalid URL */ }
    if (origin !== HOST_ORIGIN) e.preventDefault();
  });
  contents.on('will-attach-webview', (e, webPreferences, params) => {
    delete webPreferences.preload;
    webPreferences.nodeIntegration = false;
    webPreferences.contextIsolation = true;
    webPreferences.sandbox = true;
    const src = String(params.src || '');
    if (params.partition !== BROWSER_PARTITION || !(src === 'about:blank' || isWebUrl(src))) e.preventDefault();
  });
}

let win = null;
let remoteRelay = null;
let localRelay = null;
const pendingPermissions = new Map(); // requestId -> { resolve, request }
const pendingRemoteQuestions = new Map(); // requestId -> public questionnaire payload
const remoteAgentStates = new Map();
const publishedRemoteAgentStates = new Map();
const remoteMessageReceipts = new Map();
const remoteHandoffSeeds = new Map(); // projectId -> transcript carried by the next user turn
const projectStartupStatuses = new Map();
const startupSyncGuard = createStartupSyncGuard();
const projectTaskStatuses = new Map();
const projectTaskContextDeliveredAt = new Map();
const PROJECT_REVIEW_SEEN_NAMESPACE = 'project-review-seen:v1';
const PROJECT_TASK_NAMESPACE = 'project-task:v2';
const PROJECT_TASK_REFRESH_MS = 5 * 60_000;
const FORGE_REVIEW_NAMESPACE = 'review:v2';
const SEMANTIC_REVIEW_NAMESPACE = 'semantic-review:v1';
const semanticReviewInFlight = new Map();
const briefingInFlight = new Map();

function pendingQuestionsForProject(projectId) {
  return [...pendingRemoteQuestions.values()].filter((question) => question.projectId === projectId);
}

function completePermissionRequest(requestId, result, { source = 'desktop' } = {}) {
  const pending = pendingPermissions.get(requestId);
  if (!pending) return false;
  pendingPermissions.delete(requestId);
  const question = pendingRemoteQuestions.get(requestId);
  if (question) {
    pendingRemoteQuestions.delete(requestId);
    const resolved = { requestId, source };
    win?.webContents.send('permission:resolved', requestId, resolved);
    broadcastRemoteEvent(question.projectId, 'question:resolved', resolved);
  }
  pending.resolve(result);
  return true;
}

function requestAgentPermission({ signal, ...rawRequest }) {
  const request = sanitize(rawRequest);
  return new Promise((resolve) => {
    pendingPermissions.set(request.requestId, { resolve, request });
    if (request.toolName === 'AskUserQuestion') {
      const project = listProjects().find((item) => item.id === request.projectId);
      const question = normalizeRemoteQuestionRequest(request, {
        engineLabel: engineLabel(projectEngine(project)),
      });
      pendingRemoteQuestions.set(request.requestId, question);
      broadcastRemoteEvent(request.projectId, 'question:request', question);
    }
    win?.webContents.send('permission:request', request);
    signal?.addEventListener('abort', () => {
      if (completePermissionRequest(
        request.requestId,
        { behavior: 'deny', message: 'Interrupted' },
        { source: 'cancelled' },
      )) {
        win?.webContents.send('permission:cancelled', request.requestId);
      }
    }, { once: true });
  });
}

function currentRemoteAgentState(projectId) {
  const previous = remoteAgentStates.get(projectId) || {};
  const connected = !!engineFor(projectId).has?.(projectId);
  return {
    connected,
    busy: connected && previous.busy === true,
    status: connected ? (previous.status || 'idle') : 'disconnected',
    updatedAt: previous.updatedAt || Date.now(),
  };
}

function forwardSessionEvent(projectId, event) {
  const clean = sanitize(event);
  forwardToExtensions(extensions, projectId, clean);
  try {
    ensureLocalDb();
    const project = listProjects().find((item) => item.id === projectId);
    usageTracker.handle(projectId, projectEngine(project), clean);
  } catch (err) {
    console.log('[usage] accounting failed:', err?.message || err);
  }
  const next = reduceRemoteAgentState(remoteAgentStates.get(projectId), clean);
  remoteAgentStates.set(projectId, next);
  win?.webContents.send('session:event', projectId, clean);
  broadcastRemoteEvent(projectId, 'session:event', clean);
  try { taskBoard.handleEvent(projectId, clean); } catch (err) { console.error('[tasks] board update failed:', err?.message || err); }
  broadcastRemoteAgentState(projectId, currentRemoteAgentState(projectId));
}

function noteUsagePrompt(projectId, content) {
  try {
    ensureLocalDb();
    usageTracker.notePrompt(projectId, content);
  } catch (err) {
    console.log('[usage] prompt capture failed:', err?.message || err);
  }
}

function isCaptureShortcut(input) {
  if (input?.type !== 'keyDown') return false;
  const isS = (input.key || '').toLowerCase() === 's' || (input.key || '').toLowerCase() === '\u044b' || input.code === 'KeyS';
  return !!(input.control && isS && ((input.shift && !input.alt) || (input.alt && !input.shift)));
}

function sendCaptureShortcut(mode = 'area') {
  if (win && !win.isDestroyed()) win.webContents.send('capture:shortcut', { mode });
}

function registerCaptureShortcuts() {
  for (const accelerator of ['CommandOrControl+Shift+S', 'CommandOrControl+Alt+S']) {
    const ok = globalShortcut.register(accelerator, () => sendCaptureShortcut('area'));
    if (!ok) console.log('[capture] global shortcut unavailable:', accelerator);
  }
}

// --- Bridge to the embedded browser (main → renderer webview → main) ---
const pendingBrowser = new Map(); // requestId -> {resolve, reject}
let browserReq = 0;

// We take the screenshot in MAIN via CDP — webview.capturePage() in the renderer
// does a GPU readback and crashes the render process of the whole window (black screen).
async function captureBrowser() {
  const wc = browserWebContents;
  if (!wc || wc.isDestroyed()) return { error: 'browser not open' };
  try {
    if (!wc.debugger.isAttached()) wc.debugger.attach('1.3');
    await wc.debugger.sendCommand('Page.enable').catch(() => {});
    const res = await wc.debugger.sendCommand('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    return { image: res.data, url: wc.getURL() };
  } catch (err) {
    return { error: String(err.message || err) };
  }
}

function browserSend(action, params) {
  if (action === 'screenshot') return captureBrowser(); // bypassing the renderer
  return new Promise((resolve, reject) => {
    const id = `b${++browserReq}`;
    pendingBrowser.set(id, { resolve, reject });
    win?.webContents.send('browser:action', { id, action, params });
    setTimeout(() => {
      if (pendingBrowser.delete(id)) reject(new Error('browser action timeout'));
    }, 30000);
  });
}

const debugToolchain = new DebugToolchain({
  userDataPath: () => app.getPath('userData'),
  emit: (payload) => win?.webContents.send('debug:event', null, sanitize(payload)),
});

const debugManager = new DebugManager({
  emit: (projectId, payload) => {
    win?.webContents.send('debug:event', projectId, sanitize(payload));
  },
  toolchain: debugToolchain,
});

// Metabase session id from the Helmdeck browser cookie jar; never logged or returned to the agent.
async function readMetabaseSession(metabaseUrl) {
  const cookies = await electronSession.fromPartition('persist:deck-browser')
    .cookies.get({ url: metabaseUrl, name: 'metabase.SESSION' });
  return cookies[0]?.value || null;
}

// Datadog log search runs inside a hidden Datadog Logs page that uses the Helmdeck browser session: Datadog
// rejects cookie auth from outside the browser, and its public logs API rejects browser sessions. So we
// replay the Log Explorer's own call (POST /api/v1/logs-analytics/list): the page's fetch sends the
// cookies, and the UI's last list request (CSRF token in the body, x-csrf-token header) is the template
// the gateway's body is merged into. Captured values stay in memory only. The window closes after 5 idle minutes.
let datadogUiHeaders = {};
let datadogListTemplate = null;
const datadogReady = () => !!datadogListTemplate && Object.keys(datadogUiHeaders).some((name) => /csrf/i.test(name));
let datadogWindow = null;
let datadogWindowTimer = null;

async function openDatadogPage(origin, { reload = false } = {}) {
  clearTimeout(datadogWindowTimer);
  datadogWindowTimer = setTimeout(() => { datadogWindow?.destroy(); datadogWindow = null; }, 5 * 60_000);
  if (datadogWindow && !datadogWindow.isDestroyed() && !reload && datadogReady()) return datadogWindow;
  if (!datadogWindow || datadogWindow.isDestroyed()) {
    datadogWindow = new BrowserWindow({ show: false, webPreferences: { partition: 'persist:deck-browser', backgroundThrottling: false } });
  }
  datadogUiHeaders = {};
  datadogListTemplate = null;
  datadogWindow.loadURL(`${origin}/logs`).catch(() => {});
  for (let waited = 0; waited < 30_000 && !datadogReady(); waited += 500) {
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return datadogWindow;
}

async function datadogFetch(url, init = {}) {
  const { origin } = new URL(url);
  const send = (win) => {
    const request = JSON.parse(init.body || '{}');
    const body = { ...datadogListTemplate, ...request, list: { ...datadogListTemplate.list, ...request.list } };
    return win.webContents.executeJavaScript(`(async () => {
      const res = await fetch(${JSON.stringify(url)}, {
        method: 'POST',
        credentials: 'include',
        headers: ${JSON.stringify({ ...init.headers, ...datadogUiHeaders })},
        body: ${JSON.stringify(JSON.stringify(body))},
      });
      return { status: res.status, text: await res.text() };
    })()`, true);
  };
  let win = await openDatadogPage(origin);
  if (!datadogReady()) {
    throw new Error(`the Datadog Logs page did not load in the Helmdeck browser session (probably signed out). Ask the user to sign in to ${origin} in the Helmdeck browser, then retry.`);
  }
  let result = await send(win);
  if (result.status === 401 || result.status === 403) {
    // The token may be stale: reload the page for a fresh one and retry once.
    win = await openDatadogPage(origin, { reload: true });
    if (datadogReady()) result = await send(win);
  }
  return new Response(result.text, { status: result.status });
}

// Captures the Datadog UI's CSRF headers and its Log Explorer list request (in memory only).
function watchDatadogUiRequests() {
  const ses = electronSession.fromPartition('persist:deck-browser');
  ses.webRequest.onBeforeSendHeaders(
    { urls: ['https://*.datadoghq.eu/api/*', 'https://*.datadoghq.com/api/*'] },
    (details, callback) => {
      try {
        const picked = {};
        for (const [name, value] of Object.entries(details.requestHeaders || {})) {
          if (/csrf|^x-web-ui-version$/i.test(name)) picked[name] = value;
        }
        if (Object.keys(picked).some((name) => /csrf/i.test(name))) datadogUiHeaders = picked;
      } catch { /* never block the browser */ }
      callback({ requestHeaders: details.requestHeaders });
    },
  );
  ses.webRequest.onBeforeRequest(
    { urls: ['https://*.datadoghq.eu/api/v1/logs-analytics/list*', 'https://*.datadoghq.com/api/v1/logs-analytics/list*'] },
    (details, callback) => {
      try {
        const bytes = details.uploadData?.[0]?.bytes;
        if (details.method === 'POST' && bytes) {
          const body = JSON.parse(bytes.toString('utf8'));
          if (body?.list && body._authentication_token) datadogListTemplate = body;
        }
      } catch { /* never block the browser */ }
      callback({});
    },
  );
}

const makeSecureGateway = (project) => createSecureGateway({
  projectId: rootProjectId(project.id),
  configDir: app.getPath('userData'),
  getMetabaseSession: readMetabaseSession,
  datadogFetch,
  currentBrowserUrl: () => browserWebContents?.getURL?.() || '',
});

const sessions = new SessionManager({
  // factory: each query() gets its own MCP browser instance
  // (one shared instance cannot be bound to several sessions → it kept dropping off)
  makeBrowserMcp: () => createBrowserMcp({ send: browserSend }),
  makeKbMcp: (project) => createKbMcp({ projectId: rootProjectId(project.id) }),
  makeForgeMcp: (project) => createForgeMcp({ project }),
  makeDebugMcp: (project) => createDebugMcp({ project, debugManager, debugToolchain }),
  makeSecureGateway,
  emit: forwardSessionEvent,
  requestPermission: requestAgentPermission,
});

// Second agent engine (OpenAI Codex) over the codex app-server protocol. Shares the same
// renderer-facing wiring (session:event + permission:request) as the Claude SessionManager.
const codex = new CodexManager({
  makeSecureGateway,
  emit: forwardSessionEvent,
  requestPermission: requestAgentPermission,
  persistThread: setLastCodexThread,
  rolloverContext: (projectId) => buildHandoffTranscript(getProjectChatRecords(projectId), {
    from: 'the previous Codex session bucket',
    to: 'a new Codex session bucket',
  }),
  // Helmdeck capabilities (knowledge base + embedded browser) exposed to codex as dynamic tools,
  // mirroring the Claude-side MCP servers.
  dynamicTools: [...buildCodexDynamicTools({
    rootProjectId,
    browserSend,
    projectDir: (projectId) => listProjects().find((p) => p.id === projectId)?.dir || '.',
    projectById: (projectId) => listProjects().find((p) => p.id === projectId),
    debugManager,
    debugToolchain,
  })],
});

// Grok and Google AI: official CLIs driven over the Agent Client Protocol.
const acpEngines = createAcpEngines(ACP_ENGINES, {
  emit: forwardSessionEvent,
  requestPermission: requestAgentPermission,
  saveProject: updateProject,
  isRestricted: (project) => !!project.restrictedToolPrefix || !!makeSecureGateway(project),
});
const engines = { claude: sessions, codex, ...acpEngines };

const integrations = createIntegrations({
  claudeUsage: claudeUsageStatus,
  codexRateLimits: (options) => codex.rateLimits(options),
  openUrl: (url) => shell.openExternal(url).catch(() => {}),
  onLoginUrl: (engine, url) => win?.webContents.send('integrations:login-url', { engine, url }),
  // The Codex app server keeps the old sign-in in memory; it starts again on demand.
  onSignedIn: (engine) => { if (engine === 'codex') codex.stopAll(); },
});

// Private features live outside the repository as extensions (see extensions.js).
let extensions = [];
async function startExtensions() {
  const host = {
    userDataDir: app.getPath('userData'),
    log: (message) => console.log(message),
    projects: { add: addProject, update: updateProject, list: listProjects, setLastOpened, listItem: projectListItem },
    codex: {
      start: (project, options) => codex.start(project, options),
      has: (projectId) => codex.has(projectId),
      send: (projectId, content) => codex.send(projectId, content),
      steer: (projectId, content) => codex.steer(projectId, content),
      addTools: (tools) => codex.addDynamicTools(tools),
    },
    stt: { isLocalUrl: isLocalSttUrl, ensureService },
    // Open a project in the window and start its session with the given prompts.
    openProjectSession: (payload) => {
      if (!win || win.isDestroyed()) return;
      win.show();
      win.focus();
      win.webContents.send('session:handoff', payload);
    },
  };
  extensions = await loadExtensions({ roots: extensionRoots(app.getPath('userData')), host });
}

function projectUsesCodex(project) {
  return projectEngine(project) === 'codex';
}

function engineFor(projectId) {
  const project = listProjects().find((p) => p.id === projectId);
  return engines[projectEngine(project)];
}

// result of a browser action from the renderer
ipcMain.on('browser:action-result', (_e, id, result) => {
  const p = pendingBrowser.get(id);
  if (p) { pendingBrowser.delete(id); p.resolve(result); }
});

ipcMain.handle('debug:toggleDevTools', () => {
  if (!win || win.isDestroyed()) return false;
  win.webContents.toggleDevTools();
  return true;
});

ipcMain.on('monitor:event', (_e, event) => {
  monitorEvent(`renderer:${event?.type || 'event'}`, event?.payload || {});
  if (/stall|unresponsive|error|crash/i.test(String(event?.type || ''))) {
    captureProcessSnapshot(`renderer-${event.type}`);
  }
});

// IPC structured clone cannot handle functions/classes inside SDK objects
function sanitize(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function broadcastRemoteEvent(projectId, event, data) {
  const clean = sanitize(data ?? null);
  let metadata = {};
  try {
    ensureLocalDb();
    const serializedBytes = Buffer.byteLength(JSON.stringify(clean), 'utf8');
    const journaled = serializedBytes > 512 * 1024
      ? appendRemoteEvent(projectId, 'sync:snapshot-required', { sourceEvent: event, serializedBytes })
      : appendRemoteEvent(projectId, event, clean);
    metadata = { sequence: journaled.sequence, eventId: journaled.eventId };
  } catch (error) {
    console.error('[remote] event journal append failed:', error?.message || error);
  }
  remoteRelay?.broadcastEvent(projectId, event, clean, metadata);
  return metadata.sequence || 0;
}

// Tasks the agent puts on the board, shown on the desktop and in the phone app.
const taskBoard = createTaskBoard(join(app.getPath('userData'), 'project-boards'), {
  onChange: (projectId, snapshot) => {
    win?.webContents.send('board:changed', projectId, snapshot);
    broadcastRemoteEvent(projectId, 'tasks:changed', snapshot);
  },
});

function broadcastRemoteAgentState(projectId, state) {
  const previous = publishedRemoteAgentStates.get(projectId);
  if (previous
      && previous.connected === state.connected
      && previous.busy === state.busy
      && previous.status === state.status) return 0;
  publishedRemoteAgentStates.set(projectId, state);
  return broadcastRemoteEvent(projectId, 'project:state', state);
}

function currentRemoteEventSequence(projectId) {
  try {
    ensureLocalDb();
    return remoteEventHead(projectId);
  } catch (error) {
    console.error('[remote] event journal read failed:', error?.message || error);
    return 0;
  }
}

const terminals = new TerminalManager({
  emit: (projectId, channel, payload) => {
    win?.webContents.send(channel, projectId, payload);
    remoteRelay?.broadcastEvent(projectId, channel, payload);
  },
});

const remoteManager = new RemoteManager({
  dataDir: () => app.getPath('userData'),
  emit: (payload) => {
    win?.webContents.send('remote:event', sanitize(payload));
  },
});

function projectById(projectId) {
  const project = listProjects().find((p) => p.id === projectId);
  if (!project) throw new Error('Project not found');
  return project;
}

function publicProject(project) {
  const {
    chatRecords: _chatRecords,
    pinnedContext: _pinnedContext,
    ...rest
  } = project;
  return rest;
}

function projectListItem(project) {
  const { chatRecords: _chatRecords, ...rest } = project;
  return {
    ...rest,
    startupStatus: projectStartupStatuses.get(project.id) || null,
    task: projectTaskStatus(project),
  };
}

function projectTaskStatus(project) {
  if (projectTaskStatuses.has(project.id)) return projectTaskStatuses.get(project.id);
  let task = null;
  try {
    ensureLocalDb();
    task = getCache(PROJECT_TASK_NAMESPACE, project.id)?.payload || null;
  } catch { /* task metadata can refresh without a warm cache */ }
  projectTaskStatuses.set(project.id, task);
  return task;
}

function publishProjectTaskStatus(project, task, { persist = true } = {}) {
  projectTaskStatuses.set(project.id, task);
  if (persist) {
    try {
      ensureLocalDb();
      setCache(PROJECT_TASK_NAMESPACE, project.id, task);
    } catch (error) {
      console.log('[projects] task snapshot cache failed:', error?.message || error);
    }
  }
  const clean = sanitize(task);
  win?.webContents.send('projects:taskStatus', project.id, clean);
  broadcastRemoteEvent(project.id, 'project:taskStatus', clean);
}

function taskContextText(project) {
  const task = projectTaskStatus(project);
  if (task?.phase !== 'ready' || !task.linked) return '';
  const snapshot = {
    provider: task.provider,
    key: task.key,
    title: task.title,
    description: task.description,
    status: task.status,
    statusCategory: task.statusCategory,
    priorityLabel: task.priorityLabel,
    priorityRank: task.priorityRank,
    url: task.url,
    updatedAt: task.updatedAt,
    fetchedAt: task.fetchedAt,
  };
  return [
    'Helmdeck project task snapshot (read-only context; it may be refreshed between turns):',
    JSON.stringify(snapshot, null, 2),
  ].join('\n');
}

function systemPromptWithTask(project, systemPrompt = '') {
  return [systemPrompt, taskContextText(project)].filter(Boolean).join('\n\n');
}

function markTaskContextDelivered(project) {
  const task = projectTaskStatus(project);
  if (task?.phase === 'ready') projectTaskContextDeliveredAt.set(project.id, Number(task.fetchedAt) || Date.now());
}

function contentWithFreshTaskContext(projectId, content) {
  const project = listProjects().find((item) => item.id === projectId);
  if (!project) return content;
  const task = projectTaskStatus(project);
  const fetchedAt = Number(task?.fetchedAt) || 0;
  if (task?.phase !== 'ready' || !task.linked || fetchedAt <= (projectTaskContextDeliveredAt.get(projectId) || 0)) {
    return content;
  }
  const context = taskContextText(project);
  projectTaskContextDeliveredAt.set(projectId, fetchedAt);
  if (Array.isArray(content)) return [{ type: 'text', text: context }, ...content];
  return [context, String(content || '')].filter(Boolean).join('\n\n');
}

function publishProjectStartupStatus(project, status) {
  const seenAt = projectReviewSeenAt(project);
  if (status?.phase === 'ready' && seenAt == null) {
    try {
      ensureLocalDb();
      setCache(PROJECT_REVIEW_SEEN_NAMESPACE, project.id, { seenAt: Date.now() });
    } catch { /* the indicator still works for this launch without persistence */ }
    if (status.review) status = { ...status, review: { ...status.review, newComments: 0 } };
  } else if (status?.review?.newComments && seenAt >= status.review.latestCommentAt) {
    status = { ...status, review: { ...status.review, newComments: 0 } };
  }
  status = { ...status, monitor: status.monitor || projectStartupStatuses.get(project.id)?.monitor || null };
  projectStartupStatuses.set(project.id, status);
  win?.webContents.send('projects:startupStatus', project.id, sanitize(status));
}

function projectReviewSeenAt(project) {
  try {
    ensureLocalDb();
    const value = getCache(PROJECT_REVIEW_SEEN_NAMESPACE, project.id)?.payload?.seenAt;
    return value != null && Number.isFinite(Number(value)) ? Number(value) : null;
  } catch {
    return null;
  }
}

function markProjectReviewSeen(projectId) {
  const project = listProjects().find((item) => item.id === projectId);
  if (!project) throw new Error('Project not found');
  const seenAt = Date.now();
  ensureLocalDb();
  setCache(PROJECT_REVIEW_SEEN_NAMESPACE, project.id, { seenAt });
  const current = projectStartupStatuses.get(project.id);
  if (current?.review) {
    publishProjectStartupStatus(project, {
      ...current,
      review: { ...current.review, newComments: 0 },
    });
  }
  return { ok: true, seenAt };
}

let projectStartupScanStarted = false;
const notificationInbox = createNotificationInbox({
  load: () => { ensureLocalDb(); return getCache('notifications', 'inbox')?.payload; },
  save: (value) => { ensureLocalDb(); setCache('notifications', 'inbox', value); },
  publish: (value) => win?.webContents.send('notifications:changed', value),
});
ipcMain.handle('notifications:list', () => notificationInbox.snapshot());
ipcMain.handle('notifications:read', (_event, id) => notificationInbox.markRead(typeof id === 'string' ? id : null));
ipcMain.handle('notifications:clearRead', () => notificationInbox.clearRead());
const monitorActivity = createMonitorActivity({
  load: () => { ensureLocalDb(); return getCache('monitor-activity', 'state')?.payload; },
  save: (value) => { ensureLocalDb(); setCache('monitor-activity', 'state', value); },
  publish: (value) => { if (win && !win.isDestroyed()) win.webContents.send('monitor:activity-changed', value); },
});
ipcMain.handle('monitor:activity', () => monitorActivity.snapshot());
ipcMain.on('monitor:dispatch-status', (_event, id, status, detail = '') => {
  if (typeof id !== 'string' || typeof status !== 'string') return;
  monitorActivity.updateDispatch(id, status, String(detail || '').slice(0, 300));
  monitorEvent('mr-monitor:delivery', { id, status, detail });
});
const worktreeMonitor = createWorktreeMonitor({
  listProjects,
  getReviewActivity: getBranchReviewActivity,
  listPipelines,
  reviewSeenAt: projectReviewSeenAt,
  load: (key) => { ensureLocalDb(); return getCache('worktree-monitor', key)?.payload; },
  save: (key, value) => { ensureLocalDb(); setCache('worktree-monitor', key, value); },
  onStatus: (project, monitor) => {
    const current = projectStartupStatuses.get(project.id) || { phase: 'ready', git: null };
    publishProjectStartupStatus(project, {
      ...current, monitor,
      review: monitor.review || current.review,
    });
  },
  notify: (project, events) => {
    const items = notificationInbox.append(project, events);
    if (Notification.isSupported()) {
      const notification = new Notification({ title: `Helmdeck: ${project.name}`, body: events.join('\n') });
      notification.on('click', () => {
        win?.show(); win?.focus();
        win?.webContents.send('notifications:open', items[0]);
      });
      notification.show();
    }
  },
  // The renderer owns the chat ledger and request queue, so it delivers the task to the
  // checkout's own session once that agent is idle.
  dispatch: (project, tasks) => {
    const sent = tasks.map((task) => {
      const entry = monitorActivity.recordDispatch(project, task);
      monitorEvent('mr-monitor:dispatch', { id: entry.id, projectId: project.id, dir: project.dir, kind: task.kind, label: task.label });
      return { projectId: project.id, dispatchId: entry.id, ...task };
    });
    if (win && !win.isDestroyed()) win.webContents.send('monitor:dispatch', sent);
    else for (const task of sent) monitorActivity.updateDispatch(task.dispatchId, 'failed', 'Helmdeck window was closed');
  },
  onRun: (run) => {
    monitorActivity.recordRun(run);
    monitorEvent('mr-monitor:run', run);
  },
});
async function resolveProjectRebaseConflict(project, conflict) {
  const prompt = buildRebaseConflictPrompt(conflict);
  const current = projectStartupStatuses.get(project.id);
  publishProjectStartupStatus(project, {
    phase: 'resolving',
    git: {
      status: 'resolving',
      checkouts: [{
        dir: conflict.dir,
        branch: conflict.branch,
        target: conflict.target,
        status: 'resolving',
        conflicts: conflict.conflicts,
        conflictRound: conflict.round,
      }],
    },
    review: current?.review || null,
    checkedAt: 0,
  });
  const runtimeProject = { ...project, dir: conflict.dir };
  if (projectUsesCodex(project)) {
    return codex.runOneShot(runtimeProject, {
      cwd: conflict.dir,
      prompt,
      model: project.codexModel || '',
      developerInstructions: 'Resolve only the reported rebase conflicts. Follow the file and git-operation restrictions in the user prompt exactly.',
    });
  }
  return sessions.runOneShot(runtimeProject, {
    cwd: conflict.dir,
    prompt,
    model: project.model || '',
    conflictFiles: conflict.conflicts,
  });
}

async function startProjectStartupScan() {
  if (projectStartupScanStarted) return;
  projectStartupScanStarted = true;
  const projects = [...listProjects()];
  for (const project of projects) {
    publishProjectStartupStatus(project, { phase: 'pending', git: null, review: null, checkedAt: 0 });
  }
  try {
    await scanProjectsStartup(projects, {
      concurrency: 2,
      withCheckoutUpdate: startupSyncGuard.withCheckoutUpdate,
      getReviewActivity: getBranchReviewActivity,
      resolveConflict: resolveProjectRebaseConflict,
      reviewSeenAt: projectReviewSeenAt,
      onStatus: publishProjectStartupStatus,
    });
  } catch (error) {
    for (const project of projects) {
      if (projectStartupStatuses.get(project.id)?.phase === 'ready') continue;
      publishProjectStartupStatus(project, {
        phase: 'ready',
        git: { status: 'error', checkouts: [], error: String(error?.message || error) },
        review: null,
        checkedAt: Date.now(),
      });
    }
  }
}

function projectTaskCandidates() {
  const taskKey = /(?:^|[/_-])[A-Z][A-Z0-9]+-\d+\b/i;
  return listProjects().filter((project) => project.parentId || taskKey.test(project.name || ''));
}

async function runProjectTaskAgent(project, prompt, {
  timeoutMs = 2 * 60_000,
  maxTurns = 18,
  permission = taskMetadataToolPermission,
  developerInstructions = 'This is a read-only task metadata lookup. Return only the requested JSON and never modify the repository or external tracker.',
} = {}) {
  if (projectUsesCodex(project)) {
    // The Codex path stays read-only (its approval policy does not grant tracker writes yet),
    // so a start-ticket run under Codex simply reports it could not change the status.
    const result = await codex.runOneShot(project, {
      cwd: project.dir,
      prompt,
      model: project.codexModel || '',
      effort: 'low',
      serviceTier: '',
      approvalBehavior: taskMetadataApprovalBehavior,
      idPrefix: 'task-metadata',
      timeoutMs,
      developerInstructions,
    });
    return result.output || '';
  }
  const result = await sessions.runOneShot(project, {
    cwd: project.dir,
    prompt,
    model: project.model || '',
    maxTurns,
    timeoutMs,
    canUseTool: (toolName, toolInput) => permission(project.dir, toolName, toolInput),
  });
  return result.result || '';
}

const assignedProjectTickets = createProjectTicketsService({
  load: (id) => { ensureLocalDb(); return getCache('project-assigned-tickets:v1', id)?.payload || null; },
  save: (id, snapshot) => setCache('project-assigned-tickets:v1', id, snapshot),
  runAgent: (project, prompt) => runProjectTaskAgent(project, prompt, { timeoutMs: 5 * 60_000, maxTurns: 40 }),
  listProjects: () => listProjects().map((project) => ({ ...project, task: projectTaskStatus(project) })),
});

const refreshStaleTickets = createStaleTicketsRefresher({
  listProjects: () => listProjects().filter((project) => !project.parentId && existsSync(project.dir)),
  load: (id) => { ensureLocalDb(); return getCache('project-assigned-tickets:v1', id)?.payload || null; },
  refresh: (project) => assignedProjectTickets(project, {
    refresh: true,
    agentInstructions: getAgents().find((agent) => agent.id === project.agentId)?.body || '',
  }),
});

async function refreshProjectTask(project) {
  const previous = projectTaskStatus(project);
  publishProjectTaskStatus(project, { ...(previous || {}), phase: previous?.phase || 'pending', refreshing: true }, { persist: false });
  try {
    if (!existsSync(project.dir)) throw new Error('Checkout directory does not exist');
    const task = await readProjectTask(project, (prompt) => runProjectTaskAgent(project, prompt));
    publishProjectTaskStatus(project, { ...task, refreshing: false, refreshError: '' });
  } catch (error) {
    const message = String(error?.message || error).slice(0, 1000);
    const failed = previous?.phase === 'ready'
      ? { ...previous, refreshing: false, refreshError: message, lastRefreshAttemptAt: Date.now() }
      : { phase: 'error', linked: false, refreshing: false, refreshError: message, fetchedAt: Date.now() };
    publishProjectTaskStatus(project, failed);
  }
}

let projectTaskRefreshInFlight = null;
let projectTaskRefreshTimer = null;
function refreshProjectTasks() {
  if (projectTaskRefreshInFlight) return projectTaskRefreshInFlight;
  projectTaskRefreshInFlight = (async () => {
    const projects = projectTaskCandidates().filter((project) => projectTaskDue(projectTaskStatus(project)));
    let cursor = 0;
    const worker = async () => {
      while (cursor < projects.length) {
        const project = projects[cursor++];
        await refreshProjectTask(project);
      }
    };
    await Promise.all(Array.from({ length: Math.min(2, projects.length) }, worker));
  })().finally(() => { projectTaskRefreshInFlight = null; });
  return projectTaskRefreshInFlight;
}

function startProjectTaskRefresh() {
  const tick = () => {
    refreshProjectTasks().catch((error) => console.log('[projects] task refresh failed:', error?.message || error));
    refreshStaleTickets().catch((error) => console.log('[tickets] background refresh failed:', error?.message || error));
  };
  tick();
  if (projectTaskRefreshTimer) return;
  projectTaskRefreshTimer = setInterval(tick, PROJECT_TASK_REFRESH_MS);
  projectTaskRefreshTimer.unref?.();
}

async function runSemanticReviewAgent(project, prompt) {
  if (projectUsesCodex(project)) {
    const result = await codex.runOneShot(project, {
      cwd: project.dir,
      prompt,
      model: project.codexModel || '',
      effort: 'high',
      serviceTier: '',
      approvalBehavior: semanticReviewApprovalBehavior,
      idPrefix: 'semantic-review',
      timeoutMs: 12 * 60_000,
      developerInstructions: 'Perform a deep, evidence-based code review against the supplied live ticket, knowledge-base context, and diff snapshot. The read-only inspection-call budget in the user prompt is a hard upper bound: batch reads and synthesize the final JSON when the budget is exhausted. Never modify files, git state, the tracker, knowledge base, or external systems.',
    });
    return result.output || '';
  }
  const result = await sessions.runOneShot(project, {
    cwd: project.dir,
    prompt,
    model: project.model || '',
    maxTurns: 28,
    timeoutMs: 12 * 60_000,
    canUseTool: (toolName, toolInput) => semanticReviewToolPermission(project.dir, toolName, toolInput),
  });
  return result.result || '';
}

async function runBriefingAgent(project, prompt) {
  if (projectUsesCodex(project)) {
    const result = await codex.runOneShot(project, {
      cwd: project.dir,
      prompt,
      model: project.codexModel || '',
      effort: 'high',
      serviceTier: '',
      approvalBehavior: semanticReviewApprovalBehavior,
      idPrefix: 'branch-briefing',
      timeoutMs: 6 * 60_000,
      developerInstructions: 'Create an evidence-based branch walkthrough from the supplied semantic review. Read-only inspection only. Do not modify files, git state, credentials, or external systems. Return the requested JSON.',
    });
    return result.output || '';
  }
  const result = await sessions.runOneShot(project, {
    cwd: project.dir,
    prompt,
    model: project.model || '',
    maxTurns: 12,
    timeoutMs: 6 * 60_000,
    canUseTool: (toolName, toolInput) => semanticReviewToolPermission(project.dir, toolName, toolInput),
  });
  return result.result || '';
}

function semanticTaskHint(snapshot) {
  if (snapshot.kind !== 'forge-review') return '';
  const text = [
    snapshot.target?.branch,
    snapshot.target?.title,
    snapshot.target?.description,
    ...(snapshot.target?.repos || []).flatMap((repo) => [repo.branch, repo.title]),
  ].filter(Boolean).join(' ');
  return text.match(/\b[A-Z][A-Z0-9]+-\d+\b/i)?.[0]?.toUpperCase() || '';
}

async function semanticReviewTask(project, snapshot, { refresh = false } = {}) {
  const current = projectTaskStatus(project);
  const hint = semanticTaskHint(snapshot);
  const currentMatches = current?.phase === 'ready' && current.linked && (!hint || current.key === hint);
  if (snapshot.kind !== 'forge-review') return currentMatches ? current : null;
  if (!refresh && currentMatches) return current;
  try {
    return await readReviewTask(project, snapshot.target, (prompt) => runProjectTaskAgent(project, prompt));
  } catch (error) {
    console.log('[semantic-review] live ticket lookup failed:', error?.message || error);
    return currentMatches ? current : null;
  }
}

function semanticKnowledgeRevision(project) {
  const scopedProjectId = rootProjectId(project.id);
  const hash = createHash('sha256');
  for (const collection of kbCollections().sort()) {
    const entries = kbVisible(scopedProjectId, collection)
      .slice()
      .sort((a, b) => String(a.id).localeCompare(String(b.id)));
    hash.update(collection);
    for (const entry of entries) hash.update(String(entry.id)).update(String(entry.updatedAt || ''));
  }
  return hash.digest('hex');
}

function semanticKnowledgeQuery(snapshot, task) {
  const parts = [
    task?.key,
    task?.title,
    String(task?.description || '').slice(0, 2400),
    snapshot.target?.title,
    snapshot.target?.branch,
    String(snapshot.target?.description || '').slice(0, 1600),
    ...snapshot.paths.slice(0, 80),
  ];
  return parts.filter(Boolean).join('\n').slice(0, 8000);
}

async function semanticReviewKnowledge(project, snapshot, task) {
  const projectId = rootProjectId(project.id);
  const query = semanticKnowledgeQuery(snapshot, task);
  const collections = kbCollections().sort((a, b) => (a === 'default' ? -1 : b === 'default' ? 1 : a.localeCompare(b)));
  const groups = [];
  for (const collection of collections) {
    try {
      groups.push(await kbSearch(query, { projectId, collection, limit: 6 }));
    } catch (error) {
      console.log(`[semantic-review] KB search failed for ${collection}:`, error?.message || error);
      groups.push([]);
    }
  }
  const selected = [];
  const seen = new Set();
  for (let rank = 0; selected.length < 10 && groups.some((group) => rank < group.length); rank += 1) {
    for (const group of groups) {
      const hit = group[rank];
      const key = hit ? `${hit.collection}:${hit.id}` : '';
      if (!hit || seen.has(key)) continue;
      seen.add(key);
      selected.push(hit);
      if (selected.length === 10) break;
    }
  }
  let remaining = 100_000;
  return selected.map((hit) => {
    const entry = kbGet(hit.id, hit.collection);
    if (!entry || remaining <= 0) return null;
    const body = String(entry.body || '').slice(0, Math.min(20_000, remaining));
    remaining -= body.length;
    return {
      id: entry.id,
      collection: entry.collection || hit.collection || 'default',
      title: entry.title || hit.title || 'Untitled',
      type: entry.type || 'note',
      tags: entry.tags || [],
      body,
    };
  }).filter(Boolean);
}

async function projectSemanticReview(project, { refresh = false, source = null } = {}) {
  if (source?.kind === 'forge-review') {
    const sourceDir = String(source.checkoutDir || '');
    if (!sourceDir || resolve(sourceDir) !== resolve(project.dir)) {
      throw new Error('Semantic review checkout does not match the selected project');
    }
  }
  const snapshot = source?.kind === 'forge-review'
    ? semanticForgeReviewSnapshot(source)
    : await semanticDiffSnapshot(project.dir);
  if (!snapshot.changed || !snapshot.paths.length) {
    return { phase: 'empty', fingerprint: snapshot.fingerprint, review: null };
  }
  const cacheKey = `${project.id}:${snapshot.cacheKey}`;
  const kbRevision = semanticKnowledgeRevision(project);
  const taskHint = semanticTaskHint(snapshot);
  const currentTask = projectTaskStatus(project);
  if (!refresh) {
    try {
      ensureLocalDb();
      const cached = getCache(SEMANTIC_REVIEW_NAMESPACE, cacheKey)?.payload;
      if (cached) {
        return reuseCachedSemanticReview(cached, {
          fingerprint: snapshot.fingerprint,
          kbRevision,
          taskHint,
          currentTask,
          engine: projectUsesCodex(project) ? 'codex' : 'claude',
          model: projectUsesCodex(project) ? (project.codexModel || '') : (project.model || ''),
        });
      }
    } catch { /* generate without persistence */ }
  }

  const current = semanticReviewInFlight.get(cacheKey);
  if (current?.fingerprint === snapshot.fingerprint) {
    console.log(`[semantic-review] join ${snapshot.kind} ${snapshot.paths.length} files ${snapshot.fingerprint.slice(0, 10)}`);
    return current.promise;
  }
  if (current) {
    await current.promise;
    return projectSemanticReview(project, { refresh, source });
  }

  const promise = (async () => {
    const startedAt = Date.now();
    console.log(`[semantic-review] start ${snapshot.kind} ${snapshot.paths.length} files ${snapshot.fingerprint.slice(0, 10)}`);
    try {
      const generatedAt = Date.now();
      const task = await semanticReviewTask(project, snapshot, { refresh });
      const knowledge = await semanticReviewKnowledge(project, snapshot, task);
      const { review } = await generateSemanticReview(
        project,
        task,
        (prompt) => runSemanticReviewAgent(project, prompt),
        generatedAt,
        snapshot,
        knowledge,
      );
      const latest = snapshot.kind === 'working-tree' ? await semanticDiffSnapshot(project.dir) : snapshot;
      if (latest.fingerprint !== snapshot.fingerprint) {
        return {
          phase: 'error',
          fingerprint: latest.fingerprint,
          review: null,
          error: 'Changes were updated during semantic analysis. Refresh to analyze the latest diff.',
          generatedAt: Date.now(),
        };
      }
      const payload = {
        phase: 'ready',
        fingerprint: snapshot.fingerprint,
        review,
        engine: projectUsesCodex(project) ? 'codex' : 'claude',
        model: projectUsesCodex(project) ? (project.codexModel || '') : (project.model || ''),
        generatedAt,
        taskKey: task?.phase === 'ready' ? task.key : '',
        taskFetchedAt: task?.phase === 'ready' ? task.fetchedAt : 0,
        taskRevision: semanticTaskRevision(task),
        kbRevision,
        knowledgeSources: knowledge.map(({ id, collection, title }) => ({ id, collection, title })),
        stale: false,
        staleReasons: [],
      };
      try {
        ensureLocalDb();
        setCache(SEMANTIC_REVIEW_NAMESPACE, cacheKey, payload);
      } catch (error) {
        console.log('[semantic-review] cache failed:', error?.message || error);
      }
      console.log(`[semantic-review] ready ${snapshot.kind} ${snapshot.paths.length} files in ${Date.now() - startedAt}ms`);
      return payload;
    } catch (error) {
      const payload = {
        phase: 'error',
        fingerprint: snapshot.fingerprint,
        review: null,
        error: String(error?.message || error).slice(0, 2000),
        generatedAt: Date.now(),
        kbRevision,
        stale: false,
        staleReasons: [],
      };
      try {
        ensureLocalDb();
        setCache(SEMANTIC_REVIEW_NAMESPACE, cacheKey, payload);
      } catch { /* return the error even if persistence is unavailable */ }
      console.log(`[semantic-review] failed ${snapshot.kind} after ${Date.now() - startedAt}ms: ${payload.error}`);
      return payload;
    }
  })();
  semanticReviewInFlight.set(cacheKey, { fingerprint: snapshot.fingerprint, promise });
  try { return await promise; }
  finally {
    if (semanticReviewInFlight.get(cacheKey)?.promise === promise) semanticReviewInFlight.delete(cacheKey);
  }
}

function selectedBriefingSnapshot(project, source) {
  if (source?.kind !== 'forge-review' || resolve(String(source.checkoutDir || '')) !== resolve(project.dir)) {
    throw new Error('Briefing source does not match the selected review');
  }
  return semanticForgeReviewSnapshot(source);
}

async function projectBriefing(project, source, { generate = false, refresh = false, narrate = false, language = 'en', variant = 'technical' } = {}) {
  const locale = briefingLanguage(language);
  const mode = briefingVariant(variant);
  const reviewSnapshot = source ? selectedBriefingSnapshot(project, source) : null;
  const useLocalComparison = !reviewSnapshot?.changed;
  const selectedSource = useLocalComparison ? await localBranchReviewSource(project.dir) : source;
  const snapshot = useLocalComparison ? selectedBriefingSnapshot(project, selectedSource) : reviewSnapshot;
  if (!snapshot.changed) {
    return {
      phase: 'empty',
      fingerprint: snapshot.fingerprint,
      target: snapshot.target,
      message: `No differences between this branch and ${snapshot.target.base || 'main'}.`,
    };
  }
  const paths = briefingPaths(app.getPath('userData'), project, snapshot, locale, mode);
  const key = paths.report;
  if (briefingInFlight.has(key)) return briefingInFlight.get(key);
  const existing = await readBriefing(paths);
  if (narrate) {
    if (!existing?.briefing) throw new Error('No saved briefing for this branch. Create the briefing first.');
    const promise = (async () => {
      await renderBriefingVideo(existing.briefing, existing.excerpts || {}, paths.video, locale, { ttsDir: join(app.getPath('userData'), 'briefing-tts') });
      const { video: _video, ...stored } = existing;
      const report = { ...stored, videoError: '', videoNarration: 'piper-local-v1' };
      await saveBriefing(paths, report);
      return { phase: 'ready', ...report, video: paths.video, videoAvailable: true };
    })();
    briefingInFlight.set(key, promise);
    try { return await promise; }
    finally { if (briefingInFlight.get(key) === promise) briefingInFlight.delete(key); }
  }
  if (!generate || (existing && !refresh)) {
    const staleReasons = [];
    if (existing?.kbRevision && existing.kbRevision !== semanticKnowledgeRevision(project)) staleReasons.push('knowledge base');
    const taskRevision = semanticTaskRevision(projectTaskStatus(project));
    if (existing?.taskRevision && taskRevision && existing.taskRevision !== taskRevision) staleReasons.push('ticket');
    return existing
      ? { phase: 'ready', ...existing, stale: staleReasons.length > 0, staleReasons, videoAvailable: !existing.videoError && existsSync(paths.video) }
      : { phase: 'empty', fingerprint: snapshot.fingerprint, target: snapshot.target };
  }
  const promise = (async () => {
    let semantic = await projectSemanticReview(project, { source: selectedSource });
    if (semantic.phase !== 'ready' || semantic.stale) {
      semantic = await projectSemanticReview(project, { source: selectedSource, refresh: true });
    }
    if (semantic.phase !== 'ready' || !semantic.review) {
      throw new Error(semantic.error || 'Semantic review did not finish');
    }
    const notes = briefingSessionContext(getProjectChatRecords(project.id));
    const excerpts = briefingCodeExcerpts(selectedSource, snapshot.paths);
    const output = await runBriefingAgent(project, buildBriefingPrompt(snapshot, semantic.review, notes, locale, excerpts, mode));
    const briefing = parseBriefingOutput(output, snapshot.paths, mode);
    if (useLocalComparison) {
      const latest = semanticForgeReviewSnapshot(await localBranchReviewSource(project.dir));
      if (latest.fingerprint !== snapshot.fingerprint) throw new Error('Branch changed during analysis. Generate the briefing again for the latest diff.');
    }
    briefing.codeWalkthroughs = briefingCodeEvidence(selectedSource, briefing.codeWalkthroughs).filter((item) => item.lines.length);
    if (mode === 'technical' && briefing.codeWalkthroughs.length < Math.min(3, Object.keys(excerpts).length)) {
      throw new Error('Briefing code walkthroughs did not match changed diff lines. Regenerate to retry.');
    }
    const { engine, model } = briefingKey(project, snapshot);
    const report = {
      fingerprint: snapshot.fingerprint,
      target: snapshot.target,
      engine,
      model,
      language: locale,
      variant: mode,
      generatedAt: Date.now(),
      briefing,
      excerpts,
      kbRevision: semantic.kbRevision || '',
      taskRevision: semantic.taskRevision || '',
      videoError: '',
    };
    await saveBriefing(paths, report);
    try {
      await renderBriefingVideo(briefing, excerpts, paths.video, locale, { ttsDir: join(app.getPath('userData'), 'briefing-tts') });
      report.videoNarration = 'piper-local-v1';
      await saveBriefing(paths, report);
    } catch (error) {
      report.videoError = error?.code === 'ENOENT'
        ? 'FFmpeg is not installed or is not available on PATH. Install it, then regenerate.'
        : String(error?.message || error).slice(0, 600);
      await saveBriefing(paths, report);
    }
    return { phase: 'ready', ...report, video: paths.video, videoAvailable: !report.videoError && existsSync(paths.video) };
  })();
  briefingInFlight.set(key, promise);
  try { return await promise; }
  finally { if (briefingInFlight.get(key) === promise) briefingInFlight.delete(key); }
}

const REMOTE_CHAT_BATCH_BYTES = 160 * 1024;

function jsonBytes(value) {
  try { return Buffer.byteLength(JSON.stringify(value), 'utf8'); } catch { return 0; }
}

function remoteChatBatch(records = [], { cursor = records.length, maxBytes = REMOTE_CHAT_BATCH_BYTES } = {}) {
  const end = Math.max(0, Math.min(Number(cursor) || records.length, records.length));
  const limit = Math.max(16 * 1024, Math.min(Number(maxBytes) || REMOTE_CHAT_BATCH_BYTES, REMOTE_CHAT_BATCH_BYTES));
  const batch = [];
  let bytes = 2;
  let nextCursor = end;
  for (let i = end - 1; i >= 0; i -= 1) {
    const record = records[i];
    const recordBytes = jsonBytes(record) + 1;
    if (batch.length && bytes + recordBytes > limit) break;
    batch.unshift(record);
    bytes += recordBytes;
    nextCursor = i;
    if (bytes >= limit) break;
  }
  return {
    records: batch,
    nextCursor: nextCursor > 0 ? nextCursor : null,
    total: records.length,
    bytes,
  };
}

function projectChatBatch(project, opts = {}) {
  return remoteChatBatch(getProjectChatRecords(project.id), opts);
}

function remoteUserLabel(text, attachments = []) {
  const imageCount = (Array.isArray(attachments) ? attachments : []).filter((item) => String(item?.mediaType || '').startsWith('image/')).length;
  const fileCount = Math.max(0, (Array.isArray(attachments) ? attachments.length : 0) - imageCount);
  const attachmentLabel = [
    imageCount ? `${imageCount} photo${imageCount === 1 ? '' : 's'}` : '',
    fileCount ? `${fileCount} file${fileCount === 1 ? '' : 's'}` : '',
  ].filter(Boolean).join(', ');
  return [String(text || '').trim(), attachmentLabel ? `📎 ${attachmentLabel}` : ''].filter(Boolean).join('\n') || '(see attached context)';
}

function remoteProject(project) {
  return {
    ...publicProject(project),
    task: projectTaskStatus(project),
    agentState: currentRemoteAgentState(project.id),
  };
}

function virtualSlug(value) {
  const slug = String(value || '')
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}._-]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 56);
  return slug || `theory-${new Date().toISOString().slice(0, 10)}`;
}

function uniqueVirtualDir(title) {
  const root = join(homedir(), 'Helmdeck Remote Agents');
  mkdirSync(root, { recursive: true });
  const base = virtualSlug(title);
  for (let i = 0; i < 100; i += 1) {
    const suffix = i === 0 ? '' : `-${i + 1}`;
    const dir = join(root, `${base}${suffix}`);
    if (!existsSync(dir)) return dir;
  }
  return join(root, `${base}-${randomUUID().slice(0, 8)}`);
}

function writeVirtualSeedFiles(dir, { title, theory }) {
  mkdirSync(dir, { recursive: true });
  const cleanTitle = String(title || 'Theory sandbox').trim() || 'Theory sandbox';
  const cleanTheory = String(theory || '').trim();
  writeFileSync(join(dir, 'THEORY.md'), [
    `# ${cleanTitle}`,
    '',
    cleanTheory || 'Write the theory, assumptions, and experiments here.',
    '',
  ].join('\n'));
  writeFileSync(join(dir, 'AGENT.md'), [
    `# Agent brief`,
    '',
    `You are working in this sandbox only: ${dir}`,
    '',
    '- Test the theory with small, explicit files.',
    '- Keep notes and intermediate reasoning in markdown files.',
    '- Create scripts, fixtures, or docs only inside this folder.',
    '- Do not modify other Helmdeck projects from this virtual chat.',
    '',
  ].join('\n'));
  writeFileSync(join(dir, '.gitignore'), ['node_modules/', 'dist/', '.env', '*.log', ''].join('\n'));
}

function virtualAgentPrompt({ title, theory, dir }) {
  return [
    `Create and maintain a small sandbox to test this theory: ${title}`,
    '',
    theory ? `Theory:\n${theory}` : 'The user has not written details yet. Start by creating a concise plan file.',
    '',
    `Workspace: ${dir}`,
    '',
    'Work only inside this folder. Create whatever files are useful: notes, test cases, scripts, fixtures, diagrams in markdown. Start by writing a short plan and the first useful artifact.',
  ].join('\n');
}

function pathInProject(project, relPath) {
  const target = resolve(project.dir, String(relPath || ''));
  const root = resolve(project.dir);
  if (target !== root && !target.startsWith(`${root}${sep}`)) throw new Error('Path escapes project root');
  return target;
}

async function startProjectEngine(project, { resume = true } = {}) {
  await startupSyncGuard.beforeAgentStart(project.dir);
  const systemPrompt = systemPromptWithTask(project);
  const wasRunning = engineFor(project.id).has?.(project.id);
  const engine = projectEngine(project);
  if (engine !== 'claude') {
    const started = await engines[engine].start(project, { resume, model: project[engineModelKey(engine)] || '', systemPrompt });
    if (!wasRunning) markTaskContextDelivered(project);
    return started;
  }
  sessions.start(project, { resume, model: project.model || '', systemPrompt });
  if (!wasRunning) markTaskContextDelivered(project);
  return { resumed: !!(resume && project.lastSessionId) };
}

async function ensureRemoteSession(project) {
  if (engineFor(project.id).has?.(project.id)) return;
  await startProjectEngine(project, { resume: true });
}

function remoteEngineLabel(engine) {
  return engine === 'claude' ? 'Claude Code' : engineLabel(engine);
}

function consumeRemoteHandoffSeed(projectId, text) {
  const seed = remoteHandoffSeeds.get(projectId);
  if (!seed) return text;
  remoteHandoffSeeds.delete(projectId);
  return [
    seed,
    '',
    '--- New user message ---',
    String(text || '').trim() || '(see attached content)',
  ].join('\n');
}

async function switchProjectEngine({
  projectId,
  target,
  mode = 'full',
  records = null,
  source = 'mobile',
}) {
  const project = projectById(projectId);
  const from = projectEngine(project);
  const to = String(target || '').toLowerCase();
  const transferMode = ['full', 'silent', 'fresh'].includes(mode) ? mode : 'full';
  if (!isEngine(to)) throw new Error('Unsupported agent engine');
  if (to === from) {
    return { ok: true, unchanged: true, project: remoteProject(project), from, to, mode: transferMode };
  }

  const transcript = transferMode === 'fresh'
    ? ''
    : buildHandoffTranscript(Array.isArray(records) ? records : getProjectChatRecords(projectId), {
      from: remoteEngineLabel(from),
      to: remoteEngineLabel(to),
    });
  const previousEngine = engineFor(projectId);
  try { previousEngine.stop?.(projectId); } catch { /* may not be running */ }
  remoteAgentStates.set(projectId, { busy: false, status: 'idle', updatedAt: Date.now() });

  let updated = updateProject(projectId, { engine: to }) || project;
  try {
    await startProjectEngine(updated, { resume: false });
  } catch (error) {
    try { engineFor(projectId).stop?.(projectId); } catch { /* best effort */ }
    updated = updateProject(projectId, { engine: from }) || project;
    try { await startProjectEngine(updated, { resume: true }); } catch { /* keep original error */ }
    throw error;
  }

  remoteHandoffSeeds.delete(projectId);
  if (transferMode === 'silent') remoteHandoffSeeds.set(projectId, transcript);
  if (transferMode === 'full') {
    remoteAgentStates.set(projectId, { busy: true, status: 'transferring', updatedAt: Date.now() });
  }

  const payload = sanitize({
    projectId,
    project: remoteProject(updated),
    from,
    to,
    mode: transferMode,
    source,
  });
  win?.webContents.send('engine:switched', payload);
  broadcastRemoteEvent(projectId, 'engine:switched', payload);

  if (transferMode === 'full') {
    const handoffPrompt = `${transcript}\n\nYou now have the full prior context above. Reply with a one-line acknowledgement, then wait for my next instruction.`;
    const content = contentWithFreshTaskContext(projectId, handoffPrompt);
    noteUsagePrompt(projectId, content);
    await engineFor(projectId).send(projectId, content);
  }
  return { ok: true, ...payload };
}

const codexTranscribe = createCodexTranscriber(codex);
const dictationRefiner = () => (getDictationEngine() === 'whisper' ? null : codexTranscribe);
const dictationUsesWhisper = () => getDictationEngine() !== 'openai';
const liveTranscribe = createLiveTranscriber(codex, openSpeechPeer);
const dictationLive = () => (dictationUsesWhisper() ? null : liveTranscribe);

const remoteDictation = new RemoteDictationStreams({
  getRefiner: dictationRefiner,
  useWhisper: dictationUsesWhisper,
  getLive: dictationLive,
  ensureReady: async () => { if (dictationUsesWhisper()) await ensureService(); },
  transcribe: (wav, lang) => transcribe(wav, lang),
});

function startSttInBackground() {
  ensureService().catch((err) => console.error('[stt] start failed:', err?.message || err));
}

const remoteHandlers = {
  ...createRemoteModelHandlers({
    projectById, listProjects, updateProject, remoteProject, engines, claudeModels,
    agentState: currentRemoteAgentState,
    publish: (project) => {
      win?.webContents.send('project:model-changed', project);
      broadcastRemoteEvent(project.id, 'project:updated', { project });
    },
  }),
  'desktop.info': async () => ({
    name: hostname(),
    version: app.getVersion(),
    platform: process.platform,
  }),
  'integrations.status': async () => integrations.statuses(),
  'usage.dashboard': async (filters = {}) => usageDashboardData(filters),
  'usage.turn': async ({ turnId } = {}) => usageTurnData(turnId),
  'usage.limits': async ({ force = false } = {}) => usageLimitsData(force),
  'projects.list': async () => listProjects().map(remoteProject),
  'projects.add': async ({ path, start = true }) => {
    const dir = remoteExistingProjectDirectory(path);
    const project = addProject(dir, await defaultProjectName(dir));
    if (start) await ensureRemoteSession(project);
    return { project: remoteProject(project) };
  },
  'projects.create': async ({ name, parentDir = '', initGit = true, start = true }) => {
    const created = await remoteCreateProjectDirectory({ name, parentDir: parentDir || undefined, initGit });
    const project = addProject(created.dir, created.name);
    if (start) await ensureRemoteSession(project);
    return { project: remoteProject(project), created };
  },
  'worktrees.options': async ({ projectId }) => {
    const project = projectById(projectId);
    return remoteWorktreeOptions(project.dir, project.worktreesDir || '');
  },
  'worktrees.create': async ({ projectId, branch, base = '', baseDir = '', provision = true }, { deviceId } = {}) => {
    const parent = projectById(projectId);
    const created = await remoteCreateGitWorktree({ sourceDir: parent.dir, baseDir, branch, base });
    updateProject(parent.id, { worktreesDir: created.worktreesDir });
    const added = addProject(created.path, created.branch);
    let project = updateProject(added.id, { parentId: parent.id }) || added;
    const rules = inspectWorktreeRules(project.dir) || { config: null, signals: [] };
    const meta = worktreeMeta(project.id, app.getPath('userData'));
    try { mkdirSync(dirname(meta.statePath), { recursive: true }); } catch { /* best effort */ }
    const worktree = { ...meta, configTeardown: rules.config?.teardown ?? null, provisioned: provision ? 'pending' : 'manual' };
    project = updateProject(project.id, { worktree }) || project;
    if (provision) {
      await ensureRemoteSession(project);
      const prompt = remoteWorktreeProvisionPrompt(project, rules, worktree, parent);
      const remoteUserEvent = sanitize({
        type: 'deck:remote-user',
        text: prompt,
        originDeviceId: deviceId || null,
      });
      forwardSessionEvent(project.id, remoteUserEvent);
      await engineFor(project.id).send(project.id, prompt);
    }
    return { project: remoteProject(project), created, worktree, signals: rules.signals || [] };
  },
  'virtual.create': async ({ title, theory }, { deviceId } = {}) => {
    const cleanTitle = String(title || '').trim() || `Theory ${new Date().toLocaleString()}`;
    const dir = uniqueVirtualDir(cleanTitle);
    writeVirtualSeedFiles(dir, { title: cleanTitle, theory });
    const project = addProject(dir, cleanTitle);
    await ensureRemoteSession(project);
    const prompt = virtualAgentPrompt({ title: cleanTitle, theory, dir });
    const remoteUserEvent = sanitize({ type: 'deck:remote-user', text: prompt, originDeviceId: deviceId || null });
    forwardSessionEvent(project.id, remoteUserEvent);
    await engineFor(project.id).send(project.id, prompt);
    return { project: remoteProject(project), dir };
  },
  'project.snapshot': async ({ projectId }) => {
    const project = projectById(projectId);
    const chatBatch = projectChatBatch(project);
    return {
      project: remoteProject(project),
      agentState: currentRemoteAgentState(project.id),
      chatRecords: chatBatch.records,
      chatNextCursor: chatBatch.nextCursor,
      chatTotal: chatBatch.total,
      eventSequence: currentRemoteEventSequence(project.id),
      pendingQuestions: pendingQuestionsForProject(project.id),
      activeTab: project.activeTab || null,
      openTabs: project.openTabs || [],
    };
  },
  'project.chatBatch': async ({ projectId, cursor = null }) => {
    const project = projectById(projectId);
    return projectChatBatch(project, { cursor: cursor ?? undefined });
  },
  'events.sync': async ({ projectId, afterSequence = 0, limit = 500 }) => {
    projectById(projectId);
    ensureLocalDb();
    return remoteEventsAfter(projectId, afterSequence, { limit });
  },
  'events.ack': async ({ projectId, sequence = 0 }, { deviceId } = {}) => {
    projectById(projectId);
    if (!deviceId) throw new Error('Missing remote device identity');
    ensureLocalDb();
    return acknowledgeRemoteEvents(deviceId, projectId, sequence);
  },
  'session.start': async ({ projectId, resume = true }) => {
    const project = projectById(projectId);
    await ensureRemoteSession({ ...project, lastSessionId: resume ? project.lastSessionId : null });
    const agentState = currentRemoteAgentState(projectId);
    broadcastRemoteAgentState(projectId, agentState);
    return { ok: true, agentState };
  },
  'engine.switch': async ({ projectId, target, mode = 'full' }) =>
    switchProjectEngine({ projectId, target, mode, source: 'mobile' }),
  'tasks.list': async ({ projectId }) => taskBoard.snapshot(projectById(projectId).id),
  'tasks.messages': async ({ projectId, taskId }) => ({ messages: taskBoard.messages(projectById(projectId).id, taskId) }),
  'tasks.update': async ({ projectId, taskId, patch }) => taskBoard.update(projectById(projectId).id, taskId, patch),
  'tasks.remove': async ({ projectId, taskId }) => taskBoard.remove(projectById(projectId).id, taskId),
  'tasks.savePrompt': async ({ projectId, prompt }) => taskBoard.savePrompt(projectById(projectId).id, prompt),
  'tasks.removePrompt': async ({ projectId, promptId }) => taskBoard.removePrompt(projectById(projectId).id, promptId),
  'chat.send': async ({ projectId, text, attachments = [], clientMessageId = '', force = false, taskId = '' }, { deviceId } = {}) => {
    const receiptKey = clientMessageId ? `${deviceId || 'unknown'}:${clientMessageId}` : '';
    if (receiptKey && remoteMessageReceipts.has(receiptKey)) {
      return { ok: true, duplicate: true, clientMessageId };
    }
    const project = projectById(projectId);
    await ensureRemoteSession(project);
    const prepared = prepareRemoteAttachments(project.dir, attachments, clientMessageId);
    const label = remoteUserLabel(text, attachments);
    const taskCard = taskBoard.beginTurn(projectId, taskId, { id: clientMessageId, text: label });
    const body = consumeRemoteHandoffSeed(
      projectId,
      [taskCard, appendStoredFilesToPrompt(text, prepared.storedFiles)].filter(Boolean).join('\n\n'),
    );
    const imageBlocks = prepared.imageBlocks;
    const content = imageBlocks.length
      ? [...(body ? [{ type: 'text', text: body }] : []), ...imageBlocks]
      : body;
    const remoteUserEvent = sanitize({
      type: 'deck:remote-user',
      text: label,
      attachments: prepared.storedFiles,
      clientMessageId: clientMessageId || null,
      force: !!force,
      originDeviceId: deviceId || null,
    });
    forwardSessionEvent(projectId, remoteUserEvent);
    const engine = engineFor(projectId);
    const taskAwareContent = contentWithFreshTaskContext(projectId, content);
    if (force && typeof engine.steer === 'function') await engine.steer(projectId, taskAwareContent);
    else await engine.send(projectId, taskAwareContent);
    if (receiptKey) {
      remoteMessageReceipts.set(receiptKey, Date.now());
      if (remoteMessageReceipts.size > 2000) {
        const cutoff = Date.now() - 24 * 60 * 60 * 1000;
        for (const [key, timestamp] of remoteMessageReceipts) {
          if (timestamp < cutoff) remoteMessageReceipts.delete(key);
        }
      }
    }
    return { ok: true, clientMessageId, storedFiles: prepared.storedFiles };
  },
  'question.answer': async ({ projectId, requestId, answers = {} }) => {
    const question = pendingRemoteQuestions.get(String(requestId || ''));
    if (!question || question.projectId !== projectId) {
      return { ok: false, reason: 'not-pending' };
    }
    const pending = pendingPermissions.get(question.requestId);
    if (!pending) {
      pendingRemoteQuestions.delete(question.requestId);
      return { ok: false, reason: 'not-pending' };
    }
    const normalizedAnswers = normalizeRemoteQuestionAnswers(question, answers);
    completePermissionRequest(question.requestId, {
      behavior: 'allow',
      updatedInput: { ...pending.request.input, answers: normalizedAnswers },
    }, { source: 'mobile' });
    return { ok: true };
  },
  'session.interrupt': async ({ projectId }) => {
    await engineFor(projectId).interrupt(projectId);
    return { ok: true };
  },
  'fs.readFile': async ({ projectId, path }) => {
    const project = projectById(projectId);
    return readFileSync(pathInProject(project, path), 'utf8');
  },
  'fs.list': async ({ projectId, path = '' }) => {
    const project = projectById(projectId);
    return remoteListDirectory(project.dir, path, project.excludes || []);
  },
  'fs.directories': async ({ path = '' }) => remoteListDirectories(path),
  'fs.read': async ({ projectId, path }) => {
    const project = projectById(projectId);
    return remoteReadFile(project.dir, path, project.excludes || []);
  },
  'fs.readChunk': async ({ projectId, path, offset }) => {
    const project = projectById(projectId);
    return remoteReadFileChunk(project.dir, path, offset, project.excludes || []);
  },
  'fs.uploadChunk': async ({ projectId, ...part }) => remoteStoreUploadChunk(projectById(projectId).dir, part),
  'fs.writeFile': async ({ projectId, path, content }) => {
    const project = projectById(projectId);
    writeFileSync(pathInProject(project, path), String(content ?? ''));
    return { ok: true };
  },
  'git.status': async ({ projectId }) => {
    const project = projectById(projectId);
    return remoteGitStatus(project.dir);
  },
  'git.diff': async ({ projectId, path, status = '', oldPath = '' }) => {
    const project = projectById(projectId);
    return remoteGitDiff(project.dir, path, { status, oldPath });
  },
  'term.open': async ({ projectId, cols = 80, rows = 24 }) => terminals.open(projectById(projectId), { cols, rows }),
  'term.input': async ({ projectId, data }) => {
    terminals.input(projectId, String(data || ''));
    return { ok: true };
  },
  'term.resize': async ({ projectId, cols = 80, rows = 24 }) => {
    terminals.resize(projectId, cols, rows);
    return { ok: true };
  },
  'term.detach': async ({ projectId }) => {
    terminals.detach(projectId);
    return { ok: true };
  },
  // The phone shows who writes the text, so it also needs the selected engine.
  'stt.status': async () => ({ ...(await sttStatus()), engine: getDictationEngine() }),
  // Starting can take longer than the phone's RPC timeout: start in the background.
  'stt.start': async () => {
    startSttInBackground();
    return sttStatus();
  },
  'stt.stop': async () => {
    await stopService();
    return sttStatus();
  },
  'stt.stream.start': async ({ lang = 'ru' } = {}, { deviceId } = {}) =>
    remoteDictation.start({ lang }, deviceId || ''),
  'stt.stream.push': async (params = {}, { deviceId } = {}) =>
    remoteDictation.push(params, deviceId || ''),
  'stt.stream.stop': async (params = {}, { deviceId } = {}) =>
    remoteDictation.stop(params, deviceId || ''),
};

remoteRelay = new RemoteRelayClient({
  remoteManager,
  handlers: remoteHandlers,
  emit: (payload) => win?.webContents.send('remote:event', sanitize(payload)),
  log: (...args) => console.log(...args),
});

function remoteUrlIsLocal(url) {
  try {
    const host = new URL(url).hostname;
    return !host || host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0' || host.endsWith('.local');
  } catch {
    return true;
  }
}

localRelay = new RemoteLocalRelay({
  emit: (payload) => {
    win?.webContents.send('remote:event', sanitize(payload));
  },
  log: (...args) => console.log(...args),
});

async function startRemoteStack({ preferConfigured = true } = {}) {
  const snapshot = remoteManager.snapshot();
  if (!snapshot.enabled) return { relay: remoteRelay.status(), local: localRelay.status() };
  const configured = remoteManager.relayUrl();
  const configuredIsLocal = remoteUrlIsLocal(configured);

  if (preferConfigured && configured && !configuredIsLocal) {
    remoteRelay.connect(configured, { reconnect: true });
    return { relay: remoteRelay.status(), local: localRelay.status() };
  }

  await localRelay.start();
  const url = localRelay.preferredUrl(configured);
  remoteRelay.connect(url, { reconnect: true });
  return { relay: remoteRelay.status(), local: localRelay.status() };
}

// Saved bounds are valid only if they fall within one of the connected monitors
function boundsOnSomeDisplay(b) {
  if (!b) return false;
  return screen.getAllDisplays().some((d) => {
    const a = d.bounds;
    const cx = b.x + b.width / 2;
    const cy = b.y + b.height / 2;
    return cx >= a.x && cx <= a.x + a.width && cy >= a.y && cy <= a.y + a.height;
  });
}

function createWindow() {
  const saved = getWindowBounds();
  const useSaved = boundsOnSomeDisplay(saved); // the monitor may have been disconnected — then use the default

  win = new BrowserWindow({
    width: useSaved ? saved.width : 1440,
    height: useSaved ? saved.height : 900,
    ...(useSaved ? { x: saved.x, y: saved.y } : {}),
    title: 'Helmdeck',
    icon: join(__dirname, '../../assets/icon.png'),
    backgroundColor: '#0b0d10',
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      contextIsolation: true,
      sandbox: true,
      webviewTag: true, // embedded browser for the agent
    },
  });
  hardenHostWindow(win.webContents);
  if (useSaved && saved.maximized) win.maximize();
  win.removeMenu();
  // Renderer crash (black screen of the whole app): log + auto-reload, but rate-limit so a
  // crash-on-load can't spin in a reload loop. The agent sessions live in main, so a reload
  // re-attaches the UI without losing them.
  let lastReload = 0;
  win.webContents.on('render-process-gone', (_e, d) => {
    console.log('[host render-process-gone]', JSON.stringify(d));
    monitorEvent('host:render-process-gone', d);
    captureProcessSnapshot('host-render-process-gone');
    if (d?.reason === 'clean-exit' || cleanedUp) return;
    const now = Date.now();
    if (now - lastReload < 5000) { console.log('[host] reload suppressed (crash loop)'); return; }
    lastReload = now;
    if (win && !win.isDestroyed()) win.reload();
  });
  win.webContents.on('unresponsive', () => {
    console.log('[host unresponsive]');
    monitorEvent('host:unresponsive');
    captureProcessSnapshot('host-unresponsive');
  });
  // DevTools toggle (the app menu is removed, so accelerators are gone — bind keys manually).
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    const k = (input.key || '').toLowerCase();
    const isI = k === 'i' || k === '\u0448' || input.code === 'KeyI';
    if (k === 'f12' || (input.control && isI && (input.shift || !input.alt))) {
      e.preventDefault();
      win.webContents.toggleDevTools();
    }
    if (isCaptureShortcut(input)) {
      e.preventDefault();
      sendCaptureShortcut('area');
    }
  });
  win.webContents.on('console-message', (_e, level, message, line, src) => {
    if (level >= 2) console.log('[renderer]', message, `(${(src || '').split('/').pop()}:${line})`);
  });
  if (VITE_DEV) {
    win.loadURL(VITE_DEV);
    win.webContents.openDevTools({ mode: 'detach' });
  } else {
    win.loadURL('app://local/index.html');
  }

  // Remember the window position/size (debounced) — to reopen on the same monitor
  let saveTimer = null;
  const persistBounds = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      if (!win || win.isDestroyed()) return;
      const maximized = win.isMaximized();
      const b = win.getNormalBounds ? win.getNormalBounds() : win.getBounds();
      setWindowBounds({ ...b, maximized });
    }, 400);
  };
  win.on('move', persistBounds);
  win.on('resize', persistBounds);
  win.on('maximize', persistBounds);
  win.on('unmaximize', persistBounds);
  win.on('close', () => {
    if (win && !win.isDestroyed()) {
      const maximized = win.isMaximized();
      const b = win.getNormalBounds ? win.getNormalBounds() : win.getBounds();
      setWindowBounds({ ...b, maximized });
    }
  });

  // Debug: DECK_SHOT=/path.png — take a window screenshot and exit.
  // DECK_E2E=1 — before the screenshot, select the first project and send a test message.
  if (process.env.DECK_SHOT) {
    win.webContents.once('did-finish-load', () => {
      setTimeout(async () => {
        if (process.env.DECK_E2E) {
          await win.webContents.executeJavaScript(`
            (async () => {
              document.querySelector('#project-list li')?.click();
              await new Promise((r) => setTimeout(r, 3000));
              const input = document.getElementById('input');
              input.value = 'Answer in one short phrase: what is in the current directory?';
              document.getElementById('send-btn').click();
            })();
          `);
          await new Promise((r) => setTimeout(r, Number(process.env.DECK_E2E_WAIT || 45000)));
        }
        if (process.env.DECK_OPENFILE) {
          await win.webContents.executeJavaScript(`
            (async () => {
              document.querySelector('#project-list li')?.click();
              await new Promise((r) => setTimeout(r, 2500));
              openFile(${JSON.stringify(process.env.DECK_OPENFILE)});
              await new Promise((r) => setTimeout(r, 4000));
            })();
          `);
        }
        if (process.env.DECK_NAV) {
          await win.webContents.executeJavaScript(`
            (async () => {
              toggleBrowser(true);
              await new Promise((r) => setTimeout(r, 80));
              document.getElementById('br-view')?.loadURL(${JSON.stringify(process.env.DECK_NAV)});
              await new Promise((r) => setTimeout(r, 6000));
            })();
          `);
        }
        const img = await win.webContents.capturePage();
        const { writeFileSync } = await import('node:fs');
        writeFileSync(process.env.DECK_SHOT, img.toPNG());
        app.quit();
      }, 1500);
    });
  }
}

// --- Projects ---
ipcMain.handle('projects:list', () => ({
  projects: listProjects().map(projectListItem),
  lastOpenedId: getLastOpened(),
}));
ipcMain.handle('projects:get', (_e, id) => getProject(id));
ipcMain.handle('projects:qa-prepare', (_e, id) => {
  const project = getProject(id);
  const root = getProject(rootProjectId(id));
  if (!project || !root) throw new Error('Select a project before running QA.');
  return prepareProjectQa(root.dir, project.dir);
});
ipcMain.handle('projects:assignedTickets', async (_e, id, { refresh = false } = {}) => {
  const project = listProjects().find((item) => item.id === rootProjectId(id));
  if (!project) throw new Error('Project not found');
  const agentInstructions = getAgents().find((agent) => agent.id === project.agentId)?.body || '';
  return assignedProjectTickets(project, { refresh, agentInstructions });
});
ipcMain.handle('projects:ticketAnalysisPrompt', (_e, id, ticket = {}) => {
  const project = listProjects().find((item) => item.id === rootProjectId(id));
  if (!project) throw new Error('Project not found');
  const agentInstructions = getAgents().find((agent) => agent.id === project.agentId)?.body || '';
  return buildTicketAnalysisPrompt(project, ticket, agentInstructions);
});
ipcMain.handle('projects:startTicket', async (_e, id, ticket = {}) => {
  const project = listProjects().find((item) => item.id === rootProjectId(id));
  if (!project) throw new Error('Project not found');
  const agentInstructions = getAgents().find((agent) => agent.id === project.agentId)?.body || '';
  const prompt = buildTicketStartPrompt(project, ticket, agentInstructions);
  const output = await runProjectTaskAgent(project, prompt, {
    timeoutMs: 3 * 60_000,
    maxTurns: 25,
    permission: ticketStartToolPermission,
    developerInstructions: 'Move exactly one ticket to an in-progress status. Perform no other tracker or repository mutation. Return only the requested JSON.',
  });
  return parseTicketStartResult(output);
});
ipcMain.handle('projects:markReviewSeen', (_e, id) => markProjectReviewSeen(id));

// Prompt library
ipcMain.handle('prompts:list', () => getPrompts());
ipcMain.handle('prompts:save', (_e, prompts) => savePrompts(prompts));
// Agent library (system prompts)
ipcMain.handle('agents:list', () => getAgents());
ipcMain.handle('agents:save', (_e, agents) => saveAgents(agents));

// Remote phone/web access security registry. The transport/relay plugs into this layer later;
// all device trust, active connection visibility, and kill switches stay in main.
ipcMain.handle('remote:snapshot', () => remoteManager.snapshot());
ipcMain.handle('remote:setEnabled', (_e, enabled) => {
  const snapshot = remoteManager.setEnabled(enabled);
  if (snapshot.enabled) startRemoteStack().catch((err) => console.log('[remote] start failed:', err?.message || err));
  else {
    remoteRelay.disconnect();
    localRelay.stop().catch(() => {});
  }
  return snapshot;
});
ipcMain.handle('remote:createPairing', (_e, opts = {}) => remoteRelay.pairingPayload(remoteManager.createPairing(opts)));
ipcMain.handle('remote:trustDevice', (_e, payload = {}) => remoteManager.trustDevice(payload));
ipcMain.handle('remote:revokeDevice', (_e, deviceId) => remoteManager.revokeDevice(deviceId));
ipcMain.handle('remote:disconnect', (_e, sessionId) => remoteManager.disconnect(sessionId));
ipcMain.handle('remote:lockdown', () => remoteManager.lockdown());
ipcMain.handle('remote:relayStatus', () => remoteRelay.status());
ipcMain.handle('remote:relayConnect', (_e, url) => remoteRelay.connect(url, { reconnect: true }));
ipcMain.handle('remote:relayDisconnect', () => remoteRelay.disconnect());
ipcMain.handle('remote:localRelayStatus', () => localRelay.status());
ipcMain.handle('remote:localRelayStart', async () => {
  await localRelay.start();
  const url = localRelay.preferredUrl(remoteManager.relayUrl());
  remoteRelay.connect(url, { reconnect: true });
  return localRelay.status();
});
ipcMain.handle('remote:localRelayStop', async () => {
  await localRelay.stop();
  return localRelay.status();
});

// Knowledge Base
ipcMain.handle('kb:visible', (_e, projectId, collection) => kbVisible(rootProjectId(projectId), collection));
ipcMain.handle('kb:get', (_e, id, collection) => kbGet(id, collection));
ipcMain.handle('kb:save', (_e, entry) => kbSave(entry?.projectId ? { ...entry, projectId: rootProjectId(entry.projectId) } : entry));
ipcMain.handle('kb:patch', (_e, patch) => kbPatch(patch?.projectId ? { ...patch, projectId: rootProjectId(patch.projectId) } : patch));
ipcMain.handle('kb:remove', (_e, id, collection) => kbRemove(id, collection));
ipcMain.handle('kb:search', (_e, query, projectId, collection, limit) => kbSearch(query, { projectId: rootProjectId(projectId), collection, limit }));
ipcMain.handle('kb:collections', () => kbCollections());
ipcMain.handle('kb:graph', (_e, projectId, collection) => kbGraph(rootProjectId(projectId), collection));
ipcMain.handle('kb:clusters', (_e, projectId, collection) => kbClusters(rootProjectId(projectId), collection));
ipcMain.handle('kb:warm', (_e, projectId, collection) => kbWarm(rootProjectId(projectId), collection));
ipcMain.handle('kb:anonymize', (_e, projectId, opts = {}) => kbAnonymize({ ...opts, projectId: rootProjectId(projectId) }));

// Import prompts/agents from a public GitHub repo (.md files with frontmatter)
ipcMain.handle('github:importPrompts', async (_e, url) => importGithubPrompts(url));

function parseGithubUrl(url) {
  // supports github.com/owner/repo[/tree/branch/path...]
  const m = String(url).trim().match(/github\.com\/([^/]+)\/([^/]+)(?:\/tree\/([^/]+)(?:\/(.*))?)?/i);
  if (!m) return null;
  return { owner: m[1], repo: m[2].replace(/\.git$/, ''), branch: m[3] || '', path: (m[4] || '').replace(/\/$/, '') };
}

function parseFrontmatter(text) {
  // ---\nname: ...\ndescription: ...\n---\n<body>
  const fm = text.match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!fm) return { meta: {}, body: text };
  const meta = {};
  for (const line of fm[1].split('\n')) {
    const mm = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (mm) meta[mm[1].toLowerCase()] = mm[2].replace(/^["']|["']$/g, '').trim();
  }
  return { meta, body: fm[2].trim() };
}

async function ghJson(apiUrl) {
  const res = await fetch(apiUrl, {
    headers: { 'Accept': 'application/vnd.github+json', 'User-Agent': 'helmdeck' },
  });
  if (!res.ok) throw new Error(`GitHub API ${res.status}`);
  return res.json();
}

async function importGithubPrompts(url) {
  const info = parseGithubUrl(url);
  if (!info) throw new Error('Not a GitHub repo URL');
  let { owner, repo, branch, path } = info;
  if (!branch) {
    try { const r = await ghJson(`https://api.github.com/repos/${owner}/${repo}`); branch = r.default_branch || 'main'; }
    catch { branch = 'main'; }
  }
  // recursively collect .md files (with a reasonable limit)
  const out = [];
  const MAX = 80;
  async function walk(p, depth) {
    if (out.length >= MAX || depth > 4) return;
    const api = `https://api.github.com/repos/${owner}/${repo}/contents/${encodeURI(p)}?ref=${encodeURIComponent(branch)}`;
    let entries;
    try { entries = await ghJson(api); } catch { return; }
    if (!Array.isArray(entries)) entries = [entries];
    for (const e of entries) {
      if (out.length >= MAX) break;
      if (e.type === 'dir') {
        // enter subfolders only if they look like agents/prompts or it is the top level
        if (depth < 1 || /agent|prompt|command/i.test(e.name)) await walk(e.path, depth + 1);
      } else if (e.type === 'file' && /\.(md|markdown|txt)$/i.test(e.name)) {
        try {
          const raw = await fetch(e.download_url, { headers: { 'User-Agent': 'helmdeck' } });
          if (!raw.ok) continue;
          const text = await raw.text();
          if (!text.trim()) continue;
          const { meta, body } = parseFrontmatter(text);
          const name = meta.name || e.name.replace(/\.(md|markdown|txt)$/i, '');
          out.push({ name, desc: meta.description || '', body: (body || text).slice(0, 100000) });
        } catch { /* skip the file */ }
      }
    }
  }
  await walk(path, 0);
  return out;
}

// Default name: current git branch (for a worktree it is the branch name), otherwise the folder name
async function defaultProjectName(dir) {
  try {
    const { stdout } = await exec('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: dir });
    const branch = stdout.trim();
    if (branch && branch !== 'HEAD') return branch;
  } catch { /* not a git repository */ }
  return basename(dir);
}

// dir comes from the built-in picker dialog; the system dialog is a fallback
ipcMain.handle('projects:add', async (_e, dir) => {
  if (!dir) {
    const result = await dialog.showOpenDialog(win, {
      title: 'Select project directory',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    dir = result.filePaths[0];
  }
  return addProject(dir, await defaultProjectName(dir));
});

ipcMain.handle('projects:update', (_e, id, patch) => {
  const project = updateProject(id, patch);
  const codexPatch = codexPreferencePatch(patch);
  if (project && projectUsesCodex(project) && Object.keys(codexPatch).length) {
    codex.applyPreferences(codexPatch);
  }
  if (project && ('model' in patch || 'codexModel' in patch)) {
    const affected = 'codexModel' in patch && projectUsesCodex(project)
      ? listProjects().filter(projectUsesCodex)
      : [project];
    for (const item of affected) {
      broadcastRemoteEvent(item.id, 'project:updated', { project: remoteProject(item) });
    }
  }
  // excludes changed → apply deny rules to the live session immediately
  if (project && 'excludes' in patch) sessions.applyExcludes(id, project.excludes || []);
  if (project && patch.ticketLink?.live === true) publishProjectTaskStatus(project, patch.ticketLink);
  return project ? projectListItem(project) : null;
});

// Directory selection (system dialog) — for the worktree base folder
// Open a file/folder in the default external application
ipcMain.handle('shell:openPath', async (_e, p) => {
  // URL → system browser (openExternal), disk path → openPath
  if (/^https?:\/\//i.test(p)) {
    try { await shell.openExternal(p); return { ok: true }; }
    catch (e) { return { error: String(e.message || e) }; }
  }
  if (/^file:\/\//i.test(p)) {
    try { p = fileURLToPath(p); } catch { /* fall through with the original value */ }
  }
  const err = await shell.openPath(p);
  return err ? { error: err } : { ok: true };
});

ipcMain.handle('shell:showItemInFolder', async (_e, p) => {
  try {
    if (/^file:\/\//i.test(p)) p = fileURLToPath(p);
    shell.showItemInFolder(resolve(String(p || '')));
    return { ok: true };
  } catch (e) {
    return { error: String(e.message || e) };
  }
});

ipcMain.handle('dialog:pickDir', async (_e, title) => {
  const result = await dialog.showOpenDialog(win, {
    title: title || 'Select folder',
    properties: ['openDirectory', 'createDirectory'],
  });
  return result.canceled ? null : result.filePaths[0];
});

// git worktree add: new branch from the current HEAD of the source project
// Main checkout of the repository for a given folder.
// For a git worktree this is the path of the main working tree (differs from dir);
// for a regular checkout — the folder itself. null if not git.
ipcMain.handle('git:mainCheckout', async (_e, dir) => {
  try {
    const { stdout } = await exec('git', ['-C', dir, 'rev-parse', '--path-format=absolute', '--git-common-dir'], { maxBuffer: 10_000_000 });
    const commonDir = stdout.trim(); // .../<main>/.git
    if (!commonDir) return null;
    return dirname(commonDir); // .../<main>
  } catch {
    return null;
  }
});

// Rich branch info: local/remote, last commit date, author, current user
ipcMain.handle('git:branchInfo', async (_e, dir) => {
  const info = { local: [], remote: [], user: {} };
  try {
    info.user.email = (await exec('git', ['-C', dir, 'config', 'user.email'])).stdout.trim();
  } catch { /* ignore */ }
  try {
    info.user.name = (await exec('git', ['-C', dir, 'config', 'user.name'])).stdout.trim();
  } catch { /* ignore */ }
  try {
    const { stdout } = await exec('git', ['-C', dir, 'for-each-ref', '--sort=-committerdate',
      '--format=%(refname)\t%(committerdate:unix)\t%(authorname)\t%(authoremail)',
      'refs/heads', 'refs/remotes'], { maxBuffer: 10_000_000 });
    for (const line of stdout.split('\n')) {
      if (!line) continue;
      const [ref, ts, author, email] = line.split('\t');
      const rec = { ts: +ts || 0, author: author || '', email: (email || '').replace(/[<>]/g, '') };
      if (ref.startsWith('refs/heads/')) info.local.push({ ...rec, name: ref.slice(11) });
      else if (ref.startsWith('refs/remotes/')) {
        const short = ref.slice(13);
        if (short.endsWith('/HEAD')) continue;
        info.remote.push({ ...rec, name: short });
      }
    }
  } catch { /* ignore */ }
  return info;
});

// List of local branches of the source project (to choose the worktree base)
ipcMain.handle('git:localBranches', async (_e, dir) => {
  try {
    const { stdout } = await exec('git', ['-C', dir, 'branch', '--format=%(refname:short)'], { maxBuffer: 10_000_000 });
    return stdout.split('\n').map((s) => s.trim()).filter(Boolean);
  } catch { return []; }
});

// base: '' / undefined → from the current HEAD; otherwise the name of the base branch (main/master/…)
ipcMain.handle('git:worktreeAdd', async (_e, srcDir, baseDir, branch, base) => {
  const folder = branch.replace(/[/\\]/g, '-');
  const path = join(baseDir, folder);
  const addArgs = ['-C', srcDir, 'worktree', 'add', '-b', branch, path];
  if (base) addArgs.push(base); // start point of the new branch
  try {
    try { readdirSync(baseDir); } catch { /* git will not be able to create it — let it fail below */ }
    await exec('git', addArgs, { maxBuffer: 10_000_000 });
    return { ok: true, path, branch };
  } catch (err) {
    const msg = (err.stderr || err.message || '').toString();
    // branch already exists — attach it as a worktree without -b
    if (/already exists/i.test(msg)) {
      try {
        await exec('git', ['-C', srcDir, 'worktree', 'add', path, branch], { maxBuffer: 10_000_000 });
        return { ok: true, path, branch };
      } catch (err2) {
        return { error: (err2.stderr || err2.message || '').toString().trim() };
      }
    }
    return { error: msg.trim() };
  }
});

// --- Worktree lifecycle: prepare metadata, inspect setup rules, teardown resources, remove ---
// (worktreeMeta + inspectWorktreeRules are pure helpers in ./worktree.js so they're unit-tested.)

ipcMain.handle('worktree:prepare', (_e, id) => {
  const meta = worktreeMeta(id, app.getPath('userData'));
  try { mkdirSync(dirname(meta.statePath), { recursive: true }); } catch { /* ignore */ }
  return meta;
});

ipcMain.handle('worktree:inspectRules', (_e, dir) => inspectWorktreeRules(dir));

// Remove all docker resources tagged by the given --filter selectors (label / compose project).
// Tolerant: docker missing or nothing matched → no-op.
async function dockerSweep(filters) {
  const summary = [];
  const kinds = [
    { list: ['ps', '-aq'], rm: ['rm', '-f'], name: 'container' },
    { list: ['volume', 'ls', '-q'], rm: ['volume', 'rm'], name: 'volume' },
    { list: ['network', 'ls', '-q'], rm: ['network', 'rm'], name: 'network' },
  ];
  for (const filter of filters) {
    for (const k of kinds) {
      try {
        const ids = (await exec('docker', [...k.list, '--filter', filter], { maxBuffer: 10_000_000 }))
          .stdout.split('\n').map((s) => s.trim()).filter(Boolean);
        if (ids.length) { await exec('docker', [...k.rm, ...ids]); summary.push(`${ids.length} ${k.name}(s)`); }
      } catch { /* docker absent or nothing to remove */ }
    }
  }
  return summary;
}

// Reverse of provisioning: run the explicit teardown command, then sweep tagged docker resources.
ipcMain.handle('worktree:teardown', async (_e, manifest = {}, dir) => {
  const done = [];
  const shell = process.env.SHELL || '/bin/bash';
  // 1) explicit teardown command — config (authoritative) or the agent-written state file.
  let cmd = manifest.configTeardown || null;
  if (!cmd && manifest.statePath) {
    try {
      const st = JSON.parse(readFileSync(manifest.statePath, 'utf8'));
      if (st && typeof st.teardown === 'string') cmd = st.teardown;
    } catch { /* no state file — fine */ }
  }
  if (cmd) {
    try { await exec(shell, ['-lc', cmd], { cwd: dir, maxBuffer: 20_000_000 }); done.push('teardown cmd'); }
    catch (err) { done.push(`teardown failed: ${(err.stderr || err.message || '').toString().trim().slice(0, 200)}`); }
  }
  // 2) Compose databases usually live in named volumes; down -v removes those before the label sweep.
  if (manifest.composeProject) {
    try {
      await exec('docker', ['compose', '-p', manifest.composeProject, 'down', '-v', '--remove-orphans'], { cwd: dir, maxBuffer: 20_000_000 });
      done.push('compose down -v');
    } catch { /* no compose plugin/file, or already gone — label sweep below is the fallback */ }
  }
  // 3) deterministic docker sweep by label + compose project (safety net regardless of the agent).
  const filters = [];
  if (manifest.label) filters.push(`label=${manifest.label}`);
  if (manifest.composeProject) filters.push(`label=com.docker.compose.project=${manifest.composeProject}`);
  if (filters.length) done.push(...await dockerSweep(filters));
  // 4) drop the state file.
  if (manifest.statePath) { try { rmSync(manifest.statePath, { force: true }); } catch { /* ignore */ } }
  return { ok: true, done };
});

// git worktree remove: deletes the working dir and unregisters it (keeps the branch ref).
// Returns { needsForce } on a dirty/locked tree so the UI can confirm before forcing.
ipcMain.handle('git:worktreeRemove', async (_e, dir, opts = {}) => {
  let main = dir;
  try {
    const common = (await exec('git', ['-C', dir, 'rev-parse', '--path-format=absolute', '--git-common-dir'], { maxBuffer: 10_000_000 })).stdout.trim();
    if (common) main = dirname(common);
  } catch { /* not a worktree dir — fall back to dir */ }
  const args = ['-C', main, 'worktree', 'remove'];
  if (opts.force) args.push('--force', '--force'); // a second --force also overrides a locked worktree
  args.push(dir);
  try {
    await exec('git', args, { maxBuffer: 10_000_000 });
    // A still-running dev server (e.g. vite's dep cache) can recreate files right after removal.
    if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
    return { ok: true };
  } catch (err) {
    const msg = (err.stderr || err.message || '').toString();
    if (/is not a working tree|No such file or directory|does not exist/i.test(msg)) {
      try { await exec('git', ['-C', main, 'worktree', 'prune'], { maxBuffer: 10_000_000 }); return { ok: true, pruned: true }; }
      catch { /* fall through to error */ }
    }
    if (!opts.force && /use --force|contains modified or untracked|is dirty|is locked|already checked out|remove -f/i.test(msg)) {
      return { needsForce: true, error: msg.trim() };
    }
    return { error: msg.trim() };
  }
});

ipcMain.handle('os:home', () => homedir());

// --- Git-host (GitHub/GitLab) review integration ---
ipcMain.handle('forge:host', (_e, dir) => reviewHost(dir));
ipcMain.handle('forge:connect', async (_e, host, token) => {
  try { const login = await validateToken(host, token); setToken(host, token, login); return { ok: true, login }; }
  catch (err) { return { error: String(err.message || err) }; }
});
ipcMain.handle('forge:disconnect', (_e, host) => { removeToken(host); return { ok: true }; });
ipcMain.handle('forge:reviewCache', (_e, dir, sel) => {
  try {
    ensureLocalDb();
    const cached = getCache(FORGE_REVIEW_NAMESPACE, reviewCacheKey(dir, sel));
    return cached ? { status: 'ok', ...cached.payload, cachedAt: cached.updatedAt } : null;
  } catch (err) {
    return { error: String(err.message || err) };
  }
});
ipcMain.handle('forge:reviews', async (_e, dir, sel) => {
  const r = await getReview(dir, sel);
  try {
    ensureLocalDb();
    const key = reviewCacheKey(dir, sel);
    if (r?.status === 'ok') setCache(FORGE_REVIEW_NAMESPACE, key, r);
    else if (r?.status === 'no-pr' || r?.status === 'no-auth' || r?.status === 'unsupported') deleteCache(FORGE_REVIEW_NAMESPACE, key);
  } catch (err) {
    console.error('[db] review cache write failed:', err?.message || err);
  }
  return r;
});
ipcMain.handle('forge:reply', (_e, dir, ref, body) => postReply(dir, ref, body));
ipcMain.handle('forge:resolve', (_e, dir, ref, resolved) => resolveThread(dir, ref, resolved));
ipcMain.handle('forge:branches', (_e, dir) => listBranches(dir));
ipcMain.handle('forge:branchStatus', (_e, dir, remote) => branchStatus(dir, remote || 'origin'));
ipcMain.handle('forge:fetchOrigin', async (_e, dir, opts = {}) => {
  try { return await fetchOrigin(dir, opts); } catch (err) { return { error: String(err.message || err) }; }
});
ipcMain.handle('forge:pushOrigin', async (_e, dir, opts = {}) => {
  try { return await pushOriginBranch(dir, opts); } catch (err) { return { error: String(err.message || err) }; }
});
ipcMain.handle('forge:pipelineDefinitions', async (_e, dir) => {
  try { return await listPipelineDefinitions(dir); } catch (err) { return { error: String(err.message || err) }; }
});
ipcMain.handle('forge:pipelines', async (_e, dir, opts = {}) => {
  try { return await listPipelines(dir, opts); } catch (err) { return { error: String(err.message || err) }; }
});
ipcMain.handle('forge:pipeline', async (_e, dir, ref) => {
  try { return await getPipeline(dir, ref); } catch (err) { return { error: String(err.message || err) }; }
});
ipcMain.handle('forge:runPipeline', async (_e, dir, opts = {}) => {
  try { return await runPipeline(dir, opts); } catch (err) { return { error: String(err.message || err) }; }
});
ipcMain.handle('forge:retryPipeline', async (_e, dir, ref, opts = {}) => {
  try { return await retryPipeline(dir, ref, opts); } catch (err) { return { error: String(err.message || err) }; }
});
ipcMain.handle('forge:cancelPipeline', async (_e, dir, ref) => {
  try { return await cancelPipeline(dir, ref); } catch (err) { return { error: String(err.message || err) }; }
});
ipcMain.handle('forge:pipelineJobs', async (_e, dir, ref) => {
  try { return await listPipelineJobs(dir, ref); } catch (err) { return { error: String(err.message || err) }; }
});
ipcMain.handle('forge:pipelineJobLog', async (_e, dir, ref, opts = {}) => {
  try { return await getPipelineJobLog(dir, ref, opts); } catch (err) { return { error: String(err.message || err) }; }
});
ipcMain.handle('forge:pipelineArtifacts', async (_e, dir, ref) => {
  try { return await listPipelineArtifacts(dir, ref); } catch (err) { return { error: String(err.message || err) }; }
});
ipcMain.handle('forge:downloadPipelineArtifact', async (_e, dir, ref, opts = {}) => {
  try { return await downloadPipelineArtifact(dir, ref, opts); } catch (err) { return { error: String(err.message || err) }; }
});
ipcMain.handle('forge:createPr', async (_e, dir, fields) => {
  try { return await createPR(dir, fields); } catch (err) { return { error: String(err.message || err) }; }
});
ipcMain.handle('forge:updatePr', async (_e, dir, ref, patch) => {
  try { return await updatePR(dir, ref, patch); } catch (err) { return { error: String(err.message || err) }; }
});
ipcMain.handle('forge:mergeRequests', async (_e, dir, opts = {}) => {
  try { return await listMergeRequests(dir, opts); } catch (err) { return { status: 'error', error: String(err.message || err) }; }
});
ipcMain.handle('forge:mergeRequest', async (_e, dir, iid) => {
  try { return await getMergeRequest(dir, iid); } catch (err) { return { status: 'error', error: String(err.message || err) }; }
});
ipcMain.handle('forge:rerequestReview', async (_e, dir, iid, userId) => {
  try { return await rerequestReview(dir, iid, userId); } catch (err) { return { error: String(err.message || err) }; }
});

ipcMain.handle('projects:remove', (_e, id) => {
  sessions.stop(id);
  removeProject(id);
  try { ensureLocalDb(); deleteCache(PROJECT_TASK_NAMESPACE, id); } catch { /* cache cleanup is best-effort */ }
});

ipcMain.handle('projects:setLastOpened', (_e, id) => setLastOpened(id));

// --- File tree and file viewing ---
function pathInsideProject(rootPath, targetPath) {
  const root = resolve(String(rootPath || ''));
  const target = resolve(String(targetPath || ''));
  if (target !== root && !target.startsWith(root + sep)) throw new Error('Path is outside the project');
  return target;
}

function newPathInsideProject(rootPath, targetPath) {
  const target = resolve(String(targetPath || ''));
  pathInsideProject(rootPath, dirname(target));
  return target;
}

function fsError(err) {
  return { error: String(err?.message || err) };
}

ipcMain.handle('fs:readDir', (_e, dirPath) => {
  const entries = readdirSync(dirPath, { withFileTypes: true })
    .map((e) => {
      const path = join(dirPath, e.name);
      let st = null;
      try { st = statSync(path); } catch { /* keep entry usable if metadata is unavailable */ }
      return {
        name: e.name,
        path,
        isDir: e.isDirectory(),
        isSymlink: e.isSymbolicLink(),
        mtimeMs: st?.mtimeMs || 0,
        size: st?.size || 0,
      };
    })
    .sort((a, b) => (b.isDir - a.isDir) || a.name.localeCompare(b.name));
  return entries;
});

ipcMain.handle('fs:readFile', (_e, filePath) => {
  return readFilePayload(filePath);
});

ipcMain.handle('fs:writeFile', (_e, filePath, content) => {
  writeFileSync(filePath, content, 'utf8');
  invalidateScanForFile(filePath); // file edit → drop its scan cache
  return { ok: true };
});

ipcMain.handle('fs:createFile', (_e, rootPath, filePath) => {
  try {
    const abs = newPathInsideProject(rootPath, filePath);
    if (existsSync(abs)) return { error: 'File already exists' };
    writeFileSync(abs, '', { encoding: 'utf8', flag: 'wx' });
    invalidateScanForFile(abs);
    return { ok: true, path: abs };
  } catch (err) {
    return fsError(err);
  }
});

ipcMain.handle('fs:createDir', (_e, rootPath, dirPath) => {
  try {
    const abs = newPathInsideProject(rootPath, dirPath);
    if (existsSync(abs)) return { error: 'Folder already exists' };
    mkdirSync(abs);
    invalidateScanForFile(abs);
    return { ok: true, path: abs };
  } catch (err) {
    return fsError(err);
  }
});

ipcMain.handle('fs:renamePath', (_e, rootPath, fromPath, toPath) => {
  try {
    const from = pathInsideProject(rootPath, fromPath);
    const to = newPathInsideProject(rootPath, toPath);
    if (existsSync(to)) return { error: 'Target already exists' };
    renameSync(from, to);
    invalidateScanForFile(from);
    invalidateScanForFile(to);
    return { ok: true, path: to };
  } catch (err) {
    return fsError(err);
  }
});

ipcMain.handle('fs:deletePath', (_e, rootPath, targetPath) => {
  try {
    const root = resolve(String(rootPath || ''));
    const target = pathInsideProject(root, targetPath);
    if (target === root) return { error: 'Cannot delete the project root' };
    rmSync(target, { recursive: true, force: false });
    invalidateScanForFile(target);
    return { ok: true };
  } catch (err) {
    return fsError(err);
  }
});
// drop the scan cache of the project that owns the file
function invalidateScanForFile(filePath) {
  if (typeof scanCache === 'undefined') return;
  let changed = false;
  for (const k of [...scanCache.keys()]) {
    const dir = k.slice(0, k.indexOf('::'));
    if (dir && filePath.startsWith(dir)) { scanCache.delete(k); changed = true; }
  }
  if (changed) persistTrace();
}

ipcMain.handle('fs:readAttachment', (_e, filePath) => readAttachmentPayload(filePath));
// Kept for older renderer builds during an in-place desktop update.
ipcMain.handle('fs:readMedia', (_e, filePath) => readAttachmentPayload(filePath));

const SCREENSHOT_TTL_MS = 24 * 60 * 60 * 1000;
const shellQuote = (s) => `'${String(s).replace(/'/g, "'\\''")}'`;

function cleanupScreenshotFiles(dir) {
  const cutoff = Date.now() - SCREENSHOT_TTL_MS;
  try {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (!e.isFile()) continue;
      const p = join(dir, e.name);
      if (statSync(p).mtimeMs < cutoff) rmSync(p, { force: true });
    }
  } catch { /* best effort cleanup */ }
}

function screenshotDir() {
  const dir = join(tmpdir(), 'helmdeck-screenshots');
  mkdirSync(dir, { recursive: true });
  return dir;
}

async function captureScreenWithElectron(file, screenId = null) {
  const op = beginOp('capture:screen-electron', { screenId });
  const displays = screen.getAllDisplays();
  const selectedIndex = screenId == null ? -1 : displays.findIndex((d) => String(d.id) === String(screenId));
  const selected = screenId == null
    ? screen.getPrimaryDisplay()
    : displays[selectedIndex] || screen.getPrimaryDisplay();
  const scale = selected.scaleFactor || 1;
  const thumbnailSize = {
    width: Math.max(1, Math.round(selected.size.width * scale)),
    height: Math.max(1, Math.round(selected.size.height * scale)),
  };
  try {
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize });
    const source = sources.find((s) => String(s.display_id) === String(selected.id))
      || (selectedIndex >= 0 ? sources[selectedIndex] : null)
      || sources.find((s) => !s.thumbnail.isEmpty())
      || sources[0];
    if (!source || source.thumbnail.isEmpty()) {
      throw new Error('No screenshot backend succeeded. Electron desktopCapturer returned an empty screen image.');
    }
    writeFileSync(file, source.thumbnail.toPNG());
    if (!existsSync(file) || statSync(file).size <= 0) throw new Error('Electron screenshot backend produced an empty file.');
    op.end({ bytes: statSync(file).size, selectedDisplay: selected.id, sources: sources.length });
  } catch (err) {
    op.fail(err, { selectedDisplay: selected.id });
    throw err;
  }
}

const MAC_SCREENSHOT_BIN = '/usr/sbin/screencapture';

function capturedFileExists(file) {
  try { return existsSync(file) && statSync(file).size > 0; } catch { return false; }
}

async function withDeckHiddenForCapture(capture) {
  const deckWindow = win && !win.isDestroyed() ? win : null;
  const restore = !!deckWindow?.isVisible();
  if (restore) {
    deckWindow.hide();
    await new Promise((resolve) => setTimeout(resolve, 180));
  }
  try {
    return await capture();
  } finally {
    if (restore && deckWindow && !deckWindow.isDestroyed()) {
      deckWindow.show();
      deckWindow.focus();
    }
  }
}

async function captureScreenWithMac(file, screenId = null) {
  const op = beginOp('capture:screen-macos', { screenId });
  const displays = screen.getAllDisplays();
  const displayNumber = macDisplayNumber(displays, screen.getPrimaryDisplay().id, screenId);
  try {
    await withDeckHiddenForCapture(() => exec(MAC_SCREENSHOT_BIN, macScreenCaptureArgs(displayNumber, file)));
    if (!capturedFileExists(file)) throw new Error('macOS did not produce a screenshot file. Check Screen Recording permission for Helmdeck.');
    op.end({ bytes: statSync(file).size, displayNumber });
  } catch (err) {
    op.fail(err, { displayNumber });
    throw err;
  }
}

async function captureAreaWithMac(file) {
  const op = beginOp('capture:area-macos');
  let failure = null;
  try {
    await withDeckHiddenForCapture(() => exec(MAC_SCREENSHOT_BIN, macAreaCaptureArgs(file)));
  } catch (err) {
    failure = err;
  }
  const exists = capturedFileExists(file);
  if (nativeCaptureCanceled(failure, exists)) {
    op.end({ canceled: true });
    return false;
  }
  if (failure) {
    const detail = String(failure.stderr || failure.message || failure).trim();
    const err = new Error(detail || 'macOS screenshot failed. Check Screen Recording permission for Helmdeck.');
    op.fail(err);
    throw err;
  }
  if (!exists) {
    const err = new Error('macOS did not produce a screenshot file. Check Screen Recording permission for Helmdeck.');
    op.fail(err);
    throw err;
  }
  op.end({ bytes: statSync(file).size });
  return true;
}

let areaReq = 0;
async function captureAreaWithElectron(file, screenId = null) {
  const op = beginOp('capture:area-electron', { screenId });
  const displays = screen.getAllDisplays();
  const selectedIndex = screenId == null ? -1 : displays.findIndex((d) => String(d.id) === String(screenId));
  const selected = screenId == null
    ? screen.getPrimaryDisplay()
    : displays[selectedIndex] || screen.getPrimaryDisplay();
  const pickDisplays = screenId == null ? displays : [selected];

  const reqId = `area-${++areaReq}`;
  const htmlFiles = [];
  const overlays = [];

  const createOverlay = async (display) => {
    const htmlFile = join(screenshotDir(), `deck-area-${Date.now()}-${display.id}.html`);
    htmlFiles.push(htmlFile);
    const overlay = new BrowserWindow({
      x: display.bounds.x,
      y: display.bounds.y,
      width: display.bounds.width,
      height: display.bounds.height,
      frame: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      transparent: true,
      backgroundColor: '#00000000',
      webPreferences: { preload: join(__dirname, '../preload/capture-overlay.cjs'), contextIsolation: true, sandbox: true },
    });
    overlay.setAlwaysOnTop(true, 'screen-saver');
    overlay.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    overlays.push(overlay);

    const html = `<!doctype html>
<html><head><meta charset="utf-8"><style>
html,body{margin:0;width:100%;height:100%;overflow:hidden;cursor:crosshair;user-select:none;background:transparent}
#sel{position:fixed;border:1.5px solid #62e6b3;background:rgba(98,230,179,.055);box-shadow:0 0 0 9999px rgba(0,0,0,.16),0 0 0 1px rgba(4,19,12,.35) inset;display:none}
#hint{position:fixed;left:50%;top:18px;transform:translateX(-50%);padding:7px 10px;border:1px solid rgba(255,255,255,.14);border-radius:6px;background:rgba(10,13,16,.70);color:#e9ebee;font:13px system-ui;backdrop-filter:blur(8px)}
#size{position:fixed;display:none;padding:3px 6px;border-radius:5px;background:rgba(10,13,16,.78);color:#e9ebee;font:11px ui-monospace,monospace;pointer-events:none}
</style></head><body>
<div id="sel"></div><div id="size"></div><div id="hint">Drag to capture area. Esc cancels.</div>
<script>
const reqId = ${JSON.stringify(reqId)};
const displayId = ${JSON.stringify(display.id)};
let start = null;
const sel = document.getElementById('sel');
const size = document.getElementById('size');
const hint = document.getElementById('hint');
function rect(a,b){ const x=Math.min(a.x,b.x), y=Math.min(a.y,b.y); return { x, y, width:Math.abs(a.x-b.x), height:Math.abs(a.y-b.y) }; }
function draw(r){
  hint.style.display='none';
  sel.style.display='block'; sel.style.left=r.x+'px'; sel.style.top=r.y+'px'; sel.style.width=r.width+'px'; sel.style.height=r.height+'px';
  size.style.display='block'; size.textContent=Math.round(r.width)+' x '+Math.round(r.height);
  size.style.left=Math.min(window.innerWidth-90, r.x)+'px'; size.style.top=Math.max(6, r.y-26)+'px';
}
window.addEventListener('mousedown', e => { start = { x:e.clientX, y:e.clientY }; draw({ ...start, width:0, height:0 }); });
window.addEventListener('mousemove', e => { if (start) draw(rect(start, { x:e.clientX, y:e.clientY })); });
window.addEventListener('mouseup', e => {
  if (!start) return;
  const r = rect(start, { x:e.clientX, y:e.clientY });
  start = null;
  if (r.width < 4 || r.height < 4) return;
  window.captureOverlay.selected(reqId, displayId, r);
});
window.addEventListener('keydown', e => { if (e.key === 'Escape') window.captureOverlay.cancel(reqId); });
</script></body></html>`;

    writeFileSync(htmlFile, html);
    await overlay.loadFile(htmlFile);
  };

  try {
    monitorEvent('capture:area-overlays', { count: pickDisplays.length, displays: pickDisplays.map((d) => ({ id: d.id, bounds: d.bounds, scaleFactor: d.scaleFactor })) });
    for (const display of pickDisplays) await createOverlay(display);
    overlays[0]?.focus();

    const picked = await new Promise((resolve, reject) => {
    let settled = false;
    const timeout = setTimeout(() => {
      cleanup(true);
      reject(new Error('Area screenshot canceled or timed out.'));
    }, 60_000);
    const cleanup = (closeOverlay) => {
      clearTimeout(timeout);
      ipcMain.off('capture-area:selected', onSelected);
      ipcMain.off('capture-area:cancel', onCancel);
      for (const overlay of overlays) overlay.off('closed', onClosed);
      for (const htmlFile of htmlFiles) {
        try { rmSync(htmlFile, { force: true }); } catch { /* best effort */ }
      }
      if (closeOverlay) {
        for (const overlay of overlays) {
          if (!overlay.isDestroyed()) overlay.close();
        }
      }
    };
    const onSelected = (_e, id, displayId, r) => {
      if (id !== reqId) return;
      settled = true;
      cleanup(true);
      resolve({ displayId, rect: r });
    };
    const onCancel = (_e, id) => {
      if (id !== reqId) return;
      settled = true;
      cleanup(true);
      reject(new Error('Area screenshot canceled.'));
    };
    const onClosed = () => {
      cleanup(false);
      if (!settled) reject(new Error('Area screenshot canceled.'));
    };
    ipcMain.on('capture-area:selected', onSelected);
    ipcMain.on('capture-area:cancel', onCancel);
    for (const overlay of overlays) overlay.on('closed', onClosed);
    });

    const display = displays.find((d) => String(d.id) === String(picked.displayId)) || selected;
    const tmp = join(screenshotDir(), `deck-full-${Date.now()}.png`);
    await captureScreenWithElectron(tmp, display.id);
    const image = nativeImage.createFromPath(tmp);
    if (image.isEmpty()) throw new Error('Electron area picker could not capture the screen image.');

    const size = image.getSize();
    const sx = size.width / display.bounds.width;
    const sy = size.height / display.bounds.height;
    const crop = {
      x: Math.max(0, Math.round(picked.rect.x * sx)),
      y: Math.max(0, Math.round(picked.rect.y * sy)),
      width: Math.max(1, Math.round(picked.rect.width * sx)),
      height: Math.max(1, Math.round(picked.rect.height * sy)),
    };
    writeFileSync(file, image.crop(crop).toPNG());
    try { rmSync(tmp, { force: true }); } catch { /* best effort */ }
    op.end({ bytes: statSync(file).size, pickedDisplay: display.id, crop });
  } catch (err) {
    op.fail(err, { overlays: overlays.length });
    throw err;
  }
}

const captureScreensCache = new AsyncVariantCache({
  ttlMs: 2_000,
  normalize: (value) => Array.isArray(value) ? value : [],
});
ipcMain.handle('capture:screens', async (_e, opts = {}) => {
  opts = opts || {};
  const withPreviews = !!opts.previews;
  const op = beginOp('capture:screens', { previews: withPreviews });
  try {
    const result = await captureScreensCache.get(withPreviews, async () => {
      const primaryId = screen.getPrimaryDisplay()?.id;
      const displays = screen.getAllDisplays() || [];
      let sources = [];
      if (withPreviews) {
        sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 240, height: 135 } }) || [];
      }
      return displays.map((d, i) => {
        const source = withPreviews
          ? (sources.find((s) => String(s.display_id) === String(d.id))
            || sources[i]
            || sources.find((s) => !s.thumbnail.isEmpty()))
          : null;
        const preview = source && !source.thumbnail.isEmpty() ? source.thumbnail.toPNG().toString('base64') : '';
        return {
          id: d.id,
          label: `Screen ${i + 1}${d.id === primaryId ? ' (primary)' : ''}`,
          bounds: d.bounds,
          size: d.size,
          scaleFactor: d.scaleFactor,
          primary: d.id === primaryId,
          captureBackend: process.platform === 'darwin' ? 'macos-native' : 'electron',
          preview,
        };
      });
    });
    const value = result.value;
    op.end({ count: value.length, previews: withPreviews, [result.source]: true });
    return value;
  } catch (err) {
    op.fail(err, { previews: withPreviews });
    throw err;
  }
});

let captureInFlight = null;
ipcMain.handle('capture:screenshot', async (_e, opts = {}) => {
  if (captureInFlight) throw new Error('Screenshot capture is already running.');
  const op = beginOp('capture:screenshot', opts);
  const dir = screenshotDir();
  cleanupScreenshotFiles(dir);
  const file = join(dir, `deck-shot-${Date.now()}.png`);
  captureInFlight = (async () => {
    const mode = opts.mode === 'screen' ? 'screen' : 'area';
    if (process.platform === 'darwin') {
      if (mode === 'screen') await captureScreenWithMac(file, opts.screenId);
      else if (!await captureAreaWithMac(file)) return { canceled: true };
    } else if (mode === 'screen') await captureScreenWithElectron(file, opts.screenId);
    else await captureAreaWithElectron(file, opts.screenId);
    const st = statSync(file);
    if (st.size > MAX_ATTACHMENT_SIZE) return { error: 'screenshot too large (>25MB)', path: file };
    const data = readFileSync(file).toString('base64');
    return { path: file, name: basename(file), data, mediaType: 'image/png', size: st.size, isImage: true, temp: true };
  })().finally(() => { captureInFlight = null; });
  try {
    const value = await captureInFlight;
    op.end({ path: value?.path, size: value?.size, error: value?.error });
    return value;
  } catch (err) {
    op.fail(err);
    throw err;
  }
});

// Search over file contents via ripgrep (respects .gitignore, skips binaries)
// Full-text search. We run ripgrep through a LOGIN SHELL so that PATH is
// complete (when started from an icon rg may not be in PATH). If rg is missing altogether —
// we fall back to a pure JS walk (slower, but always works).
ipcMain.handle('search:content', async (_e, dir, query) => {
  if (!query || query.trim().length < 2) return [];
  const rg = await rgSearch(dir, query);
  if (rg) return rg;
  return jsGrep(dir, query);
});

async function rgSearch(dir, query) {
  const shell = process.env.SHELL || '/bin/bash';
  // -F: search as a literal (exact substring), -i and --smart-case for case.
  const cmd =
    `cd ${shellQuote(dir)} && rg --line-number --no-heading --color never ` +
    `--smart-case -F --max-columns 240 --max-count 8 -e ${shellQuote(query)} .`;
  try {
    const { stdout } = await exec(shell, ['-lc', cmd], { maxBuffer: 20_000_000 });
    return parseRg(stdout);
  } catch (err) {
    // code 1 = no matches (but rg exists) → return an empty array, no fallback
    if (err && err.code === 1 && !/not found|No such file/i.test(String(err.stderr || ''))) {
      return [];
    }
    // 127 / ENOENT / "command not found" → rg is not installed → signal to fall back
    return null;
  }
}

function parseRg(stdout) {
  const out = [];
  for (const line of stdout.split('\n')) {
    if (!line || out.length >= 400) break;
    const m = line.match(/^(.+?):(\d+):(.*)$/);
    if (m) out.push({ file: m[1].replace(/^\.\//, ''), line: +m[2], text: m[3].slice(0, 240) });
  }
  return out;
}

// Fallback search in pure JS (when ripgrep is unavailable).
const TEXT_EXT = new Set([
  'js','jsx','ts','tsx','mjs','cjs','json','css','scss','less','html','vue','svelte',
  'md','txt','yml','yaml','toml','ini','env','sh','bash','zsh','py','rb','go','rs',
  'java','kt','c','h','cpp','hpp','cs','php','sql','graphql','gql','xml','conf','dockerfile',
]);
function jsGrep(dir, query) {
  const out = [];
  const needle = query.toLowerCase();
  const LIMIT = 400;
  const walk = (d) => {
    if (out.length >= LIMIT) return;
    let entries;
    try { entries = readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (out.length >= LIMIT) return;
      const full = join(d, e.name);
      if (e.isDirectory()) {
        if (SKIP_DIRS.has(e.name)) continue;
        walk(full);
      } else if (e.isFile()) {
        const dot = e.name.lastIndexOf('.');
        const ext = dot >= 0 ? e.name.slice(dot + 1).toLowerCase() : '';
        if (ext && !TEXT_EXT.has(ext) && e.name.toLowerCase() !== 'dockerfile') continue;
        let content;
        try {
          const st = statSync(full);
          if (st.size > 2_000_000) continue; // skip huge files
          content = readFileSync(full, 'utf8');
        } catch { continue; }
        if (content.includes('\u0000')) continue; // binary (NUL byte)
        const lines = content.split('\n');
        let hits = 0;
        for (let i = 0; i < lines.length && hits < 8; i++) {
          if (lines[i].toLowerCase().includes(needle)) {
            out.push({ file: full.slice(dir.length).replace(/^\//, ''), line: i + 1, text: lines[i].slice(0, 240) });
            hits++;
            if (out.length >= LIMIT) return;
          }
        }
      }
    }
  };
  walk(dir);
  return out;
}

// --- Context engineering: context inventory ---
// Find memory files (CLAUDE.md / AGENTS.md) that Claude Code mixes
// into the context: the project, its .claude/, parent directories and the global ~/.claude.
ipcMain.handle('context:memory', (_e, dir) => {
  const out = [];
  const seen = new Set();
  const add = (path, label, scope) => {
    if (seen.has(path)) return;
    try {
      if (!existsSync(path)) return;
      const txt = readFileSync(path, 'utf8');
      seen.add(path);
      out.push({ path, label, scope, chars: txt.length });
    } catch { /* no access — skip */ }
  };
  const home = homedir();
  // up the tree from the project to home: CLAUDE.md / AGENTS.md
  let d = dir;
  for (let i = 0; i < 24 && d && d !== '/'; i++) {
    const isProj = d === dir;
    add(join(d, 'CLAUDE.md'), isProj ? 'CLAUDE.md' : `${d}/CLAUDE.md`, isProj ? 'project' : 'parent');
    add(join(d, 'AGENTS.md'), isProj ? 'AGENTS.md' : `${d}/AGENTS.md`, isProj ? 'project' : 'parent');
    if (isProj) add(join(d, '.claude', 'CLAUDE.md'), '.claude/CLAUDE.md', 'project');
    if (d === home) break;
    d = dirname(d);
  }
  // global
  add(join(home, '.claude', 'CLAUDE.md'), '~/.claude/CLAUDE.md', 'global');
  return out;
});

// --- Project dependency graph (JS/TS imports) ---
const DEP_EXT = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'];
function resolveImport(fromFile, spec) {
  if (!spec.startsWith('.')) return null; // external package — skip
  const base = join(dirname(fromFile), spec);
  const tries = [base, ...DEP_EXT.map((e) => base + e), ...DEP_EXT.map((e) => join(base, 'index' + e))];
  for (const c of tries) { try { if (statSync(c).isFile()) return c; } catch { /* none */ } }
  return null;
}
ipcMain.handle('dep:graph', async (_e, dir) => {
  const changed = new Set();
  try {
    const r = await runGit(dir, ['status', '--porcelain']);
    if (r.ok) for (const line of r.out.split('\n')) {
      const f = line.slice(3).trim();
      if (f) changed.add(join(dir, f.replace(/^"|"$/g, '')));
    }
  } catch { /* not git */ }

  const files = [];
  const walk = (d) => {
    if (files.length > 6000) return;
    let entries; try { entries = readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(join(d, e.name)); }
      else if (DEP_EXT.includes(extname(e.name))) files.push(join(d, e.name));
    }
  };
  walk(dir);

  const importRe = /(?:from|require\s*\(|import\s*\(|import)\s*['"]([^'"]+)['"]/g;
  const edges = [];
  const used = new Set();
  for (const f of files) {
    let txt; try { txt = readFileSync(f, 'utf8'); } catch { continue; }
    if (txt.length > 500000) continue;
    let m;
    while ((m = importRe.exec(txt))) {
      const target = resolveImport(f, m[1]);
      if (target && target !== f) { edges.push([f, target]); used.add(f); used.add(target); }
    }
  }
  const rel = (p) => p.slice(dir.length + 1);
  const nodeSet = new Set(used);
  for (const c of changed) if (files.includes(c)) nodeSet.add(c);
  const nodes = [...nodeSet].slice(0, 600).map((p) => ({
    id: rel(p), label: p.slice(p.lastIndexOf('/') + 1), changed: changed.has(p),
  }));
  const ids = new Set(nodes.map((n) => n.id));
  const seen = new Set();
  const edgeOut = [];
  for (const [a, b] of edges) {
    const e = { source: rel(a), target: rel(b) };
    const k = `${e.source}>${e.target}`;
    if (ids.has(e.source) && ids.has(e.target) && !seen.has(k)) { seen.add(k); edgeOut.push(e); }
  }
  return { nodes, edges: edgeOut, changedCount: nodes.filter((n) => n.changed).length };
});

// Search for symbol references (for call tracing) — rg on a word boundary
ipcMain.handle('refs:find', async (_e, dir, symbol) => {
  if (!symbol || symbol.trim().length < 2) return [];
  const shell = process.env.SHELL || '/bin/bash';
  const cmd =
    `cd ${shellQuote(dir)} && rg --line-number --no-heading --color never ` +
    `-w -F --max-columns 200 --max-count 300 -e ${shellQuote(symbol)} .`;
  try {
    const { stdout } = await exec(shell, ['-lc', cmd], { maxBuffer: 20_000_000 });
    return parseRg(stdout).slice(0, 300);
  } catch (err) {
    if (err && err.code === 1 && !/not found|No such file/i.test(String(err.stderr || ''))) return [];
    return jsGrep(dir, symbol).slice(0, 300); // fallback without rg
  }
});

// --- Recursive call graph (skeleton of the upward call chain), cache ON DISK ---
// Cumulative index: having scanned a symbol once, we reuse it in
// later traces. Invalidated when files in the project are written.
const SCAN_TTL = 30 * 60 * 1000;
let _trace = { scans: {}, reports: {} }; // loaded from file at startup
try { _trace = loadTraceCache(); } catch { _trace = { scans: {}, reports: {} }; }
const scanCache = new Map(Object.entries(_trace.scans || {}));
const reportsCache = _trace.reports || {};

let _persistTimer = null;
function persistTrace() {
  clearTimeout(_persistTimer);
  _persistTimer = setTimeout(() => {
    try { saveTraceCache({ scans: Object.fromEntries(scanCache), reports: reportsCache }); } catch { /* disk busy */ }
  }, 1500);
}
function clearScanCache(dir) {
  if (!dir) { scanCache.clear(); persistTrace(); return; }
  for (const k of [...scanCache.keys()]) if (k.startsWith(`${dir}::`)) scanCache.delete(k);
  persistTrace();
}

async function rgWordRefs(dir, symbol) {
  const shell = process.env.SHELL || '/bin/bash';
  const cmd =
    `cd ${shellQuote(dir)} && rg --line-number --no-heading --color never ` +
    `-w -F --max-columns 200 --max-count 400 -e ${shellQuote(symbol)} .`;
  try {
    const { stdout } = await exec(shell, ['-lc', cmd], { maxBuffer: 20_000_000 });
    return parseRg(stdout);
  } catch (err) {
    if (err && err.code === 1 && !/not found|No such file/i.test(String(err.stderr || ''))) return [];
    return jsGrep(dir, symbol);
  }
}

// Declarations of functions/methods/classes in DIFFERENT languages (C-like)
const DECL_RES_BRACE = [
  /^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s+([A-Za-z0-9_$]+)/,         // JS/TS
  /^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z0-9_$]+)\s*=\s*(?:async\s*)?(?:function\b|\([^)]*\)\s*=>|[A-Za-z_$][\w$]*\s*=>)/, // JS arrow/expr
  /\bfunc\s+(?:\([^)]*\)\s*)?([A-Za-z0-9_]+)\s*\(/,                                    // Go
  /\bfn\s+([A-Za-z0-9_]+)\s*\(/,                                                       // Rust
  /^\s*(?:export\s+)?(?:abstract\s+)?(?:final\s+)?class\s+([A-Za-z0-9_$]+)/,           // class
  /^\s*(?:pub\s+|public\s+|private\s+|protected\s+|static\s+|async\s+|override\s+|final\s+|virtual\s+|func\s+|fun\s+|def\s+)*([A-Za-z0-9_$]+)\s*\([^;{]*\)\s*(?::[^={]+)?\{/, // method (Java/C#/Kotlin/Swift/PHP/…)
];
const CTRL_KW = new Set(['if', 'for', 'while', 'switch', 'catch', 'return', 'function', 'await', 'constructor', 'else', 'do', 'try', 'foreach', 'with', 'match', 'when']);
function matchDecl(line) {
  for (const re of DECL_RES_BRACE) { const m = line.match(re); if (m && m[1] && !CTRL_KW.has(m[1])) return m[1]; }
  return null;
}
// Languages with INDENTATION-based blocks (Python, Ruby, etc.)
function enclosingByIndent(lines, idx, re) {
  const usageIndent = (lines[idx].match(/^(\s*)/)[1] || '').length;
  for (let i = idx - 1; i >= 0; i -= 1) {
    const m = lines[i].match(re);
    if (m && (m[1] || '').length < usageIndent) return m[2];
  }
  for (let i = idx; i >= 0; i -= 1) { const m = lines[i].match(re); if (m) return m[2]; } // fallback
  return null;
}
// Name of the function/method/class ENCLOSING line idx (by file language)
function enclosingSymbol(lines, idx, ext) {
  if (ext === '.py') return enclosingByIndent(lines, idx, /^(\s*)(?:async\s+)?def\s+([A-Za-z0-9_]+)/);
  if (ext === '.rb') return enclosingByIndent(lines, idx, /^(\s*)def\s+([A-Za-z0-9_?!]+)/);
  // C-like: by curly-brace balance, bottom to top
  let depth = 0;
  for (let i = idx; i >= 0 && idx - i < 1500; i -= 1) {
    const line = lines[i];
    depth += (line.match(/\}/g) || []).length - (line.match(/\{/g) || []).length;
    if (depth < 0) { // this line opened a block enclosing idx
      for (let j = i; j >= Math.max(0, i - 3); j -= 1) { const n = matchDecl(lines[j]); if (n) return n; }
      depth = 0; // the block is not a function (if/for/…) — go to the outer one
    }
  }
  // fallback: nearest declaration above
  for (let i = idx; i >= 0 && idx - i < 1500; i -= 1) { const n = matchDecl(lines[i]); if (n) return n; }
  return null;
}

async function scanSymbol(dir, symbol) {
  const key = `${dir}::${symbol}`;
  const cached = scanCache.get(key);
  if (cached && (Date.now() - cached.at) < SCAN_TTL) return cached.sites;
  const refs = await rgWordRefs(dir, symbol);
  const sites = [];
  for (const r of refs) {
    const abs = join(dir, r.file);
    let lines; try { lines = readFileSync(abs, 'utf8').split('\n'); } catch { continue; }
    const caller = enclosingSymbol(lines, r.line - 1, extname(r.file).toLowerCase());
    sites.push({ file: r.file, line: r.line, caller: caller || null, text: r.text.trim().slice(0, 160) });
  }
  scanCache.set(key, { sites, at: Date.now() });
  persistTrace();
  return sites;
}

// Trace reports (markdown with diagrams) — on disk, per project
ipcMain.handle('trace:getReport', (_e, projectId, symbol) => reportsCache[`${projectId}::${symbol}`] || null);
ipcMain.handle('trace:saveReport', (_e, projectId, symbol, markdown) => {
  reportsCache[`${projectId}::${symbol}`] = { markdown, at: Date.now() };
  persistTrace();
});

ipcMain.handle('trace:callers', async (_e, dir, rootSymbol, opts = {}) => {
  const maxDepth = opts.maxDepth || 6;
  const maxNodes = opts.maxNodes || 160;
  const visited = new Set([rootSymbol]);
  const edges = [];
  const roots = new Set();
  const indexed = new Set();    // which symbols were actually scanned this time
  let frontier = [rootSymbol];
  let depth = 0;
  const seenEdge = new Set();
  while (frontier.length && depth < maxDepth && visited.size < maxNodes) {
    const next = [];
    for (const sym of frontier) {
      const sites = await scanSymbol(dir, sym);
      indexed.add(sym);
      let hasCaller = false;
      for (const st of sites) {
        if (!st.caller || st.caller === sym) continue; // declaration/unknown
        hasCaller = true;
        const k = `${st.caller}>${sym}>${st.file}:${st.line}`;
        if (!seenEdge.has(k)) { seenEdge.add(k); edges.push({ from: st.caller, to: sym, file: st.file, line: st.line }); }
        if (!visited.has(st.caller)) { visited.add(st.caller); next.push(st.caller); }
        if (visited.size >= maxNodes) break;
      }
      if (!hasCaller) roots.add(sym);
    }
    frontier = next;
    depth++;
  }
  return {
    root: rootSymbol,
    edges,
    entryPoints: [...roots],
    nodes: [...visited],
    indexedCount: indexed.size,
    cachedTotal: scanCache.size,
    truncated: visited.size >= maxNodes || depth >= maxDepth,
  };
});

// Sizes (in bytes ≈ characters) for a set of files — for token estimation
ipcMain.handle('context:fileSizes', (_e, paths) => {
  return (paths || []).map((p) => {
    try { return { path: p, chars: statSync(p).size }; }
    catch { return { path: p, chars: 0 }; }
  });
});

// Recursive project file list for quick search (Ctrl+P)
const SKIP_DIRS = new Set(['.git', 'node_modules', '.cache', 'dist', 'build', '.next', 'target', '.venv', '__pycache__']);
ipcMain.handle('fs:listFiles', (_e, root, excludes = []) => {
  const out = [];
  const exSet = new Set(excludes);
  const LIMIT = 30000;
  const walk = (dir, rel) => {
    if (out.length >= LIMIT) return;
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); }
    catch { return; }
    for (const e of entries) {
      const childRel = rel ? `${rel}/${e.name}` : e.name;
      if (exSet.has(childRel)) continue;
      if (e.isDirectory()) {
        if (SKIP_DIRS.has(e.name)) continue;
        walk(join(dir, e.name), childRel);
      } else if (e.isFile()) {
        out.push(childRel);
        if (out.length >= LIMIT) return;
      }
    }
  };
  walk(root, '');
  return out;
});

// --- Linters: project ESLint + JSON validation → markers for the editor ---
function findEslintBin(dir) {
  let d = dir;
  for (let i = 0; i < 12 && d && d !== '/'; i++) {
    const bin = join(d, 'node_modules', '.bin', 'eslint');
    if (existsSync(bin)) return bin;
    d = dirname(d);
  }
  return null;
}

function runWithStdin(bin, args, cwd, input) {
  return new Promise((resolve) => {
    let p;
    try { p = spawn(bin, args, { cwd }); } catch { return resolve({ out: '', code: -1 }); }
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', () => {});
    p.on('close', (code) => resolve({ out, code }));
    p.on('error', () => resolve({ out: '', code: -1 }));
    try { p.stdin.end(input); } catch { /* ignore */ }
  });
}

function jsonErrorMarker(content, err) {
  // V8: "... in JSON at position N (line X column Y)" or just position N
  const msg = String(err.message || err);
  let line = 1; let col = 1;
  const lc = msg.match(/line (\d+) column (\d+)/i);
  if (lc) { line = +lc[1]; col = +lc[2]; }
  else {
    const pos = msg.match(/position (\d+)/i);
    if (pos) {
      const idx = +pos[1];
      const before = content.slice(0, idx);
      line = before.split('\n').length;
      col = idx - before.lastIndexOf('\n');
    }
  }
  return [{ line, column: col, endLine: line, endColumn: col + 1, message: msg, severity: 'error', source: 'json' }];
}

ipcMain.handle('lint:run', async (_e, dir, absPath, content) => {
  const ext = (absPath.split('.').pop() || '').toLowerCase();
  if (ext === 'json') {
    try { JSON.parse(content); return []; } catch (e) { return jsonErrorMarker(content, e); }
  }
  const lintable = new Set(['js', 'jsx', 'ts', 'tsx', 'mjs', 'cjs', 'vue']);
  if (!lintable.has(ext)) return [];
  const bin = findEslintBin(dir);
  if (!bin) return [];
  const { out } = await runWithStdin(
    bin, ['--stdin', '--stdin-filename', absPath, '--format', 'json'], dir, content,
  );
  if (!out) return [];
  try {
    const results = JSON.parse(out);
    const msgs = (results[0] && results[0].messages) || [];
    return msgs.map((m) => ({
      line: m.line || 1,
      column: m.column || 1,
      endLine: m.endLine || m.line || 1,
      endColumn: m.endColumn || (m.column ? m.column + 1 : 2),
      message: `${m.message}${m.ruleId ? ` (${m.ruleId})` : ''}`,
      severity: m.severity === 2 ? 'error' : 'warning',
      source: 'eslint',
    }));
  } catch { return []; }
});

// --- Git operations (run locally → use the user's git config) ---
// We run git through the user's LOGIN shell so that their profile and
// environment are picked up: credential helper, SSH_AUTH_SOCK, ~/.gitconfig, PATH — exactly as in the terminal.
async function runGit(dir, args) {
  const shell = process.env.SHELL || '/bin/bash';
  const cmd = `cd ${shellQuote(dir)} && git ${args.map(shellQuote).join(' ')}`;
  try {
    const { stdout, stderr } = await exec(shell, ['-lc', cmd], {
      maxBuffer: 10_000_000,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }, // do not hang on an interactive prompt
    });
    return { ok: true, out: (stdout + stderr).trim() };
  } catch (err) {
    return { ok: false, out: (err.stdout || '') + (err.stderr || err.message || ''), error: true };
  }
}

// Per-file change statistics (added/removed) for treemap/heatmap
ipcMain.handle('git:diffStat', async (_e, dir) => {
  const changes = (await workspaceChanges(dir).catch(() => null)) || [];
  const repos = [...new Set(changes.map((change) => change.repo || ''))];
  const map = new Map();
  const normalizeStatPath = (raw) => {
    const file = String(raw || '').trim();
    if (file.includes('{') && file.includes(' => ')) {
      return file.replace(/\{[^{}]* => ([^{}]*)\}/g, '$1');
    }
    const arrow = file.lastIndexOf(' => ');
    return arrow < 0 ? file : file.slice(arrow + 4);
  };
  const parse = (out, prefix) => {
    for (const line of out.split('\n')) {
      const m = line.match(/^(\d+|-)\t(\d+|-)\t(.+)$/);
      if (!m) continue;
      const added = m[1] === '-' ? 0 : +m[1];
      const removed = m[2] === '-' ? 0 : +m[2];
      const file = prefix + normalizeStatPath(m[3]);
      const e = map.get(file) || { added: 0, removed: 0 };
      e.added += added; e.removed += removed;
      map.set(file, e);
    }
  };
  await Promise.all(repos.flatMap((repo) => [[], ['--staged']].map(async (staged) => {
    const result = await runGit(join(dir, repo), ['diff', '--numstat', ...staged]);
    if (result.ok) parse(result.out, repo ? `${repo}/` : '');
  })));
  return [...map.entries()].map(([file, v]) => ({ file, added: v.added, removed: v.removed }));
});

ipcMain.handle('git:pull', (_e, dir) => runGit(dir, ['pull', '--ff-only']));
ipcMain.handle('git:fetch', (_e, dir) => runGit(dir, ['fetch', '--all', '--prune']));

ipcMain.handle('git:push', async (_e, dir) => {
  let r = await runGit(dir, ['push']);
  // no upstream — push and set upstream for the current branch
  if (!r.ok && /no upstream|has no upstream/i.test(r.out)) {
    const b = (await exec('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: dir })).stdout.trim();
    r = await runGit(dir, ['push', '-u', 'origin', b]);
  }
  return r;
});

ipcMain.handle('git:commit', async (_e, dir, message, stageAll) => {
  if (stageAll) {
    const add = await runGit(dir, ['add', '-A']);
    if (!add.ok) return add;
  }
  return runGit(dir, ['commit', '-m', message]);
});

// Commit only the selected files
ipcMain.handle('git:commitFiles', async (_e, dir, message, files) => {
  if (!files || !files.length) return { ok: false, out: 'No files selected' };
  let groups;
  try { groups = await groupByCheckout(dir, files); } catch (e) { return { ok: false, out: e.message, error: true }; }
  const results = [];
  for (const group of groups) {
    const add = await runGit(group.cwd, ['add', '--', ...group.files]);
    const result = add.ok ? await runGit(group.cwd, ['commit', '-m', message, '--', ...group.files]) : add;
    results.push(group.prefix ? { ...result, out: `${group.prefix.slice(0, -1)}: ${result.out}` } : result);
  }
  const failed = results.some((result) => !result.ok);
  return { ok: !failed, out: results.map((result) => result.out).join('\n\n'), ...(failed ? { error: true } : {}) };
});

// File rollback (like WebStorm): tracked → to HEAD, untracked → delete
ipcMain.handle('git:revertFile', async (_e, dir, relPath) => {
  let group;
  try { [group] = await groupByCheckout(dir, [relPath]); } catch (e) { return { ok: false, out: e.message, error: true }; }
  const { cwd, files: [file] } = group;
  const tracked = await runGit(cwd, ['ls-files', '--error-unmatch', '--', file]);
  if (tracked.ok) {
    await runGit(cwd, ['restore', '--staged', '--', file]); // unstage if it was staged
    return runGit(cwd, ['checkout', 'HEAD', '--', file]);
  }
  try { rmSync(join(dir, relPath), { force: true }); return { ok: true, out: `removed ${relPath}` }; }
  catch (e) { return { ok: false, out: String(e.message || e), error: true }; }
});

// Rollback of a single hunk/set of lines: we get a ready unified patch and apply it in reverse
// to the working tree (git apply -R). The patch is built in the frontend from git diff HEAD.
ipcMain.handle('git:revertHunk', async (_e, dir, patch) => {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn('git', ['apply', '-R', '--recount', '--whitespace=nowarn', '-'], { cwd: dir });
    } catch (e) {
      resolve({ ok: false, out: String(e.message || e), error: true });
      return;
    }
    let err = '';
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => resolve({ ok: false, out: String(e.message || e), error: true }));
    child.on('close', (code) =>
      resolve(code === 0
        ? { ok: true, out: 'reverted' }
        : { ok: false, out: err.trim() || `git apply exited ${code}`, error: true }));
    child.stdin.on('error', () => {});
    child.stdin.write(patch);
    child.stdin.end();
  });
});

ipcMain.handle('git:branches', async (_e, dir) => {
  const r = await runGit(dir, ['branch', '--format=%(refname:short)']);
  if (!r.ok) return { branches: [], current: null };
  const current = (await runGit(dir, ['rev-parse', '--abbrev-ref', 'HEAD'])).out;
  return { branches: r.out.split('\n').map((s) => s.trim()).filter(Boolean), current };
});

ipcMain.handle('git:checkout', (_e, dir, branch) => runGit(dir, ['checkout', branch]));

// --- Git ---
// Current branch (or null if not git / detached)
ipcMain.handle('git:branch', async (_e, dir) => {
  try {
    const { stdout } = await exec('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: dir });
    const b = stdout.trim();
    return b && b !== 'HEAD' ? b : (b === 'HEAD' ? '(detached)' : null);
  } catch {
    return null;
  }
});

// null — no git repository here or one level down; otherwise [{status, path, oldPath?, repo?, branch?}]
ipcMain.handle('git:status', (_e, dir) => workspaceChanges(dir).catch(() => null));

ipcMain.handle('git:diff', async (_e, dir, file, opts = {}) => (
  file ? workspaceFileDiff(dir, file, opts) : exec('git', ['diff', 'HEAD'], { cwd: dir, maxBuffer: 10_000_000 }).then((r) => r.stdout, () => '')
));

ipcMain.handle('git:semanticDiff', async (_e, projectId, opts = {}) => {
  const project = projectById(projectId);
  return projectSemanticReview(project, { refresh: !!opts.refresh, source: opts.source || null });
});

ipcMain.handle('review:briefing', async (_e, projectId, opts = {}) => {
  const project = projectById(projectId);
  return projectBriefing(project, opts.source, { generate: !!opts.generate, refresh: !!opts.refresh, narrate: !!opts.narrate, language: opts.language, variant: opts.variant });
});

ipcMain.handle('review:openBriefingVideo', async (_e, videoPath) => {
  const playablePath = await stageBriefingVideo(app.getPath('userData'), videoPath, join(homedir(), 'Videos', 'Helmdeck Briefings'));
  return openBriefingVideo(playablePath, { openPath: (path) => shell.openPath(path) });
});

// --- Sessions ---
ipcMain.handle('session:start', async (_e, projectId, { resume, systemPrompt, model } = {}) => {
  const project = listProjects().find((p) => p.id === projectId);
  if (!project) throw new Error('Project not found');
  await startupSyncGuard.beforeAgentStart(project.dir);
  const effectiveSystemPrompt = systemPromptWithTask(project, systemPrompt);
  const wasRunning = engineFor(projectId).has?.(projectId);
  // model: explicit arg → project's saved choice → engine default (inherits settings)
  const engine = projectEngine(project);
  if (engine !== 'claude') {
    const started = await engines[engine].start(project, { resume, model: model || project[engineModelKey(engine)] || '', systemPrompt: effectiveSystemPrompt });
    if (!wasRunning) markTaskContextDelivered(project);
    return { resumed: !!started?.resumed, engine };
  }
  sessions.start(project, { resume, systemPrompt: effectiveSystemPrompt, model: model || project.model || '' });
  if (!wasRunning) markTaskContextDelivered(project);
  return { resumed: !!(resume && project.lastSessionId), engine: 'claude' };
});

ipcMain.handle('board:list', (_e, projectId) => taskBoard.snapshot(projectId));
ipcMain.handle('board:messages', (_e, projectId, taskId) => taskBoard.messages(projectId, taskId));
ipcMain.handle('board:update', (_e, projectId, taskId, patch) => taskBoard.update(projectId, taskId, patch));
ipcMain.handle('board:remove', (_e, projectId, taskId) => taskBoard.remove(projectId, taskId));
ipcMain.handle('board:savePrompt', (_e, projectId, prompt) => taskBoard.savePrompt(projectId, prompt));
ipcMain.handle('board:removePrompt', (_e, projectId, promptId) => taskBoard.removePrompt(projectId, promptId));

// Starts a desktop turn. `task` = { taskId, id, text } when the message was written in a task.
function desktopTurnContent(projectId, content, task) {
  const card = taskBoard.beginTurn(projectId, task?.taskId || '', task);
  const withCard = !card ? content
    : (typeof content === 'string' ? `${card}\n\n${content}` : [{ type: 'text', text: card }, ...content]);
  return contentWithFreshTaskContext(projectId, consumeRemoteHandoffSeed(projectId, withCard));
}

ipcMain.handle('session:send', (_e, projectId, text, task) => {
  const content = desktopTurnContent(projectId, text, task);
  noteUsagePrompt(projectId, content);
  return engineFor(projectId).send(projectId, content);
});

ipcMain.handle('session:steer', (_e, projectId, text, task) => {
  const engine = engineFor(projectId);
  const content = desktopTurnContent(projectId, text, task);
  noteUsagePrompt(projectId, content);
  return typeof engine.steer === 'function' ? engine.steer(projectId, content) : engine.send(projectId, content);
});

ipcMain.handle('session:interrupt', (_e, projectId) => engineFor(projectId).interrupt(projectId));
ipcMain.handle('session:setModel', (_e, projectId, model) => engineFor(projectId).setModel(projectId, model));
ipcMain.handle('session:setEffort', (_e, projectId, effort) => sessions.setEffort(projectId, effort));
ipcMain.handle('codex:status', (_e, projectId) => {
  const project = listProjects().find((p) => p.id === projectId);
  if (!project || !projectUsesCodex(project)) throw new Error('Codex project not found');
  return codex.status(projectId);
});

// Auto model router: a separate Haiku session classifies the task (outside the chat)
const classifier = new Classifier({ model: 'haiku' });
ipcMain.handle('model:classify', (_e, text) => classifier.classify(text));

// Topic tabs: a separate Haiku session labels chat bubbles with tickets / incidents; each topic
// is its own JSON file of message references under <userData>/project-topics/<projectId>/.
const topicStore = createTopicStore(join(app.getPath('userData'), 'project-topics'));
const topicClassifier = new TopicClassifier({ model: 'haiku' });
const topicChains = new Map();
const TOPIC_BATCH = 20;
const TOPIC_CONTEXT = 2;
const TOPIC_PROMPT_TOPICS = 60;

// One operation at a time per project (classification can take seconds; edits must not race it).
function serializeTopics(projectId, fn) {
  const key = String(projectId || '');
  const run = (topicChains.get(key) || Promise.resolve()).then(fn, fn);
  const tail = run.catch(() => {});
  topicChains.set(key, tail);
  tail.then(() => { if (topicChains.get(key) === tail) topicChains.delete(key); });
  return run;
}

async function topicReply(projectId, fn) {
  return serializeTopics(projectId, async () => {
    try {
      const extra = (await fn()) || {};
      return { ...extra, topics: await topicStore.listTopics(projectId) };
    } catch (error) {
      let topics = [];
      try { topics = await topicStore.listTopics(projectId); } catch { /* keep empty */ }
      return { topics, error: error?.message || String(error) };
    }
  });
}

function sanitizeTopicItems(items) {
  const out = [];
  for (const item of Array.isArray(items) ? items : []) {
    if (!item || typeof item.h !== 'string' || !/^[0-9a-f]{8}$/.test(item.h)) continue;
    out.push({
      ts: Number.isFinite(item.ts) ? item.ts : 0,
      h: item.h,
      cls: item.cls === 'assistant' ? 'assistant' : 'user',
      text: String(item.text || '').slice(0, 4000),
    });
  }
  return out;
}

async function classifyTopicItems(projectId, rawItems) {
  const all = sanitizeTopicItems(rawItems);
  const done = await topicStore.classifiedSet(projectId);
  const seen = new Set();
  const fresh = [];
  all.forEach((item, index) => {
    if (done.has(item.h) || seen.has(`${item.h}:${item.ts}`)) return;
    seen.add(`${item.h}:${item.ts}`);
    fresh.push({ item, index });
  });
  for (let start = 0; start < fresh.length; start += TOPIC_BATCH) {
    const batch = fresh.slice(start, start + TOPIC_BATCH);
    const first = batch[0].index;
    const members = new Set(batch.map((entry) => entry.index));
    const context = [];
    for (let k = Math.max(0, first - TOPIC_CONTEXT); k < first; k += 1) if (!members.has(k)) context.push(all[k]);
    const topics = (await topicStore.listTopics(projectId)).slice(0, TOPIC_PROMPT_TOPICS);
    const messages = [
      ...context.map((item) => ({ role: item.cls, text: item.text, context: true })),
      ...batch.map(({ item }, i) => ({ i, role: item.cls, text: item.text })),
    ];
    const result = await topicClassifier.classify({ topics, messages });
    // A timeout must not mark messages as classified, or they would never be retried.
    if (result.failed) throw new Error('Topic classifier did not answer in time');
    const refsByTopic = new Map();
    for (const entry of result.assign) {
      const { item } = batch[entry.i];
      const ids = [...entry.topics];
      for (const fresh of entry.new) {
        const topic = await topicStore.createTopic(projectId, { key: fresh.key, title: fresh.title, kind: fresh.kind });
        if (!ids.includes(topic.id)) ids.push(topic.id);
      }
      for (const id of ids.slice(0, 2)) {
        if (!refsByTopic.has(id)) refsByTopic.set(id, []);
        refsByTopic.get(id).push({ ts: item.ts, h: item.h, cls: item.cls });
      }
    }
    for (const [id, refs] of refsByTopic) await topicStore.addRefs(projectId, id, refs);
    await topicStore.markClassified(projectId, batch.map(({ item }) => item.h));
  }
}

ipcMain.handle('topics:list', (_e, projectId) => topicReply(projectId, () => null));
ipcMain.handle('topics:classify', (_e, projectId, items) => topicReply(projectId, () => classifyTopicItems(projectId, items)));
ipcMain.handle('topics:create', (_e, projectId, input = {}) => topicReply(projectId, async () => ({
  topic: await topicStore.createTopic(projectId, { title: input?.title, prompt: input?.prompt, kind: 'custom' }),
})));
ipcMain.handle('topics:update', (_e, projectId, topicId, patch = {}) => topicReply(projectId, () => (
  topicStore.updateTopic(projectId, topicId, { title: patch?.title, prompt: patch?.prompt }))));
ipcMain.handle('topics:delete', (_e, projectId, topicId) => topicReply(projectId, () => topicStore.deleteTopic(projectId, topicId)));
ipcMain.handle('topics:add-refs', (_e, projectId, topicId, refs) => topicReply(projectId, () => topicStore.addRefs(projectId, topicId, refs)));
ipcMain.handle('session:stop', (_e, projectId) => engineFor(projectId).stop(projectId));
ipcMain.handle('session:stopTask', (_e, projectId, taskId) => engineFor(projectId).stopTask(projectId, taskId));

// Per-engine model list + auth status (for the engine/model picker).
ipcMain.handle('engine:switch', (_e, projectId, target, mode = 'full', records = []) =>
  switchProjectEngine({ projectId, target, mode, records, source: 'desktop' }));
ipcMain.handle('engine:models', (_e, engine) => (engine === 'claude' ? claudeModels() : engines[engine].listModels()));

function usageFilters(input = {}) {
const grokLimits = createGrokLimits();

  const range = input.range === 'all' ? 'all' : Math.max(1, Math.min(365, Number(input.range) || 7));
  return {
    since: range === 'all' ? 0 : Date.now() - range * 24 * 60 * 60 * 1000,
    projectId: input.projectId || '',
    engine: isEngine(input.engine) ? input.engine : '',
    limit: input.limit,
    grokLimits,
    offset: input.offset,
  };
}

function usageDashboardData(filters = {}) {
  ensureLocalDb();
  const data = usageStore.dashboard(usageFilters(filters));
  const names = new Map(listProjects().map((project) => [project.id, project.name]));
  data.projects = data.projects.map((row) => ({ ...row, project_name: names.get(row.project_id) || row.project_id }));
  data.history = data.history.map((row) => ({ ...row, project_name: names.get(row.project_id) || row.project_id }));
  data.current = filters.projectId ? usageTracker.snapshot(filters.projectId) : null;
  return data;
}

function usageTurnData(turnId) {
  ensureLocalDb();
  return usageStore.turnDetails(String(turnId || ''));
}

async function usageLimitsData(force = false) {
  ensureLocalDb();
  const status = await loadUsageLimits({
    force: !!force,
    claudeUsage: claudeUsageStatus,
    codexRateLimits: (options) => codex.rateLimits(options),
    store: usageStore,
  });
  win?.webContents.send('usage:limits-updated', sanitize(status));
  return status;
}

ipcMain.handle('usage:dashboard', (_e, filters = {}) => usageDashboardData(filters));
ipcMain.handle('usage:turn', (_e, turnId) => usageTurnData(turnId));
ipcMain.handle('usage:limits', (_e, force = false) => usageLimitsData(force));
ipcMain.handle('integrations:status', () => integrations.statuses());
ipcMain.handle('integrations:login', (_e, engine) => integrations.login(engine));
ipcMain.handle('agentRuntimes:status', () => agentRuntimesStatus());
ipcMain.handle('agentRuntimes:update', async (_e, kind) => {
  engines[kind]?.stopAll();
  return updateAgentRuntime(kind);
});
ipcMain.handle('agentRuntimes:install', (_e, kind) => installAgentRuntime(kind));

// --- Skills and Hooks (read from disk: we know exactly what is in which folder) ---
function readSkillsFrom(dir, source) {
  const out = [];
  let names;
  try { names = readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const d of names) {
    if (!d.isDirectory()) continue;
    const md = join(dir, d.name, 'SKILL.md');
    let content;
    try { content = readFileSync(md, 'utf8'); } catch { continue; }
    const fm = content.match(/^---\n([\s\S]*?)\n---/);
    let name = d.name;
    let description = '';
    if (fm) {
      const nm = fm[1].match(/^name:\s*(.+)$/m);
      const dm = fm[1].match(/^description:\s*(.+)$/m);
      if (nm) name = nm[1].trim();
      if (dm) description = dm[1].trim();
    }
    out.push({ name, description, path: md, dir: join(dir, d.name), source });
  }
  return out;
}

ipcMain.handle('env:skills', (_e, projectDir) => {
  const home = homedir();
  return [
    ...readSkillsFrom(join(home, '.claude', 'skills'), 'user (~/.claude/skills)'),
    ...(projectDir ? readSkillsFrom(join(projectDir, '.claude', 'skills'), 'project (.claude/skills)') : []),
  ];
});

ipcMain.handle('env:hooks', (_e, projectDir) => {
  const home = homedir();
  const files = [
    { path: join(home, '.claude', 'settings.json'), label: 'user (~/.claude/settings.json)' },
    { path: join(home, '.claude', 'settings.local.json'), label: 'user local' },
    ...(projectDir ? [
      { path: join(projectDir, '.claude', 'settings.json'), label: 'project (.claude/settings.json)' },
      { path: join(projectDir, '.claude', 'settings.local.json'), label: 'project local' },
    ] : []),
  ];
  const out = [];
  for (const f of files) {
    let cfg;
    try { cfg = JSON.parse(readFileSync(f.path, 'utf8')); } catch { continue; }
    const hooks = cfg.hooks || {};
    for (const [event, matchers] of Object.entries(hooks)) {
      for (const m of (Array.isArray(matchers) ? matchers : [])) {
        for (const h of (m.hooks || [])) {
          out.push({ source: f.label, path: f.path, event, matcher: m.matcher || '*', command: h.command || h.type || '' });
        }
      }
    }
  }
  // plus scripts in .claude/hooks/
  const hookDirs = [
    { dir: join(home, '.claude', 'hooks'), label: 'user (~/.claude/hooks)' },
    ...(projectDir ? [{ dir: join(projectDir, '.claude', 'hooks'), label: 'project (.claude/hooks)' }] : []),
  ];
  for (const hd of hookDirs) {
    let entries;
    try { entries = readdirSync(hd.dir, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      if (e.isFile()) out.push({ source: hd.label, path: join(hd.dir, e.name), event: 'script', matcher: '', command: e.name });
    }
  }
  return out;
});

// --- MCP servers ---
ipcMain.handle('mcp:status', (_e, projectId) => engineFor(projectId).mcpStatus(projectId));
ipcMain.handle('mcp:reconnect', (_e, projectId, name) => engineFor(projectId).mcpReconnect(projectId, name));
ipcMain.handle('mcp:toggle', (_e, projectId, name, enabled) => engineFor(projectId).mcpToggle(projectId, name, enabled));

// History of the project's previous session (to restore the chat feed in the UI)
ipcMain.handle('session:history', async (_e, projectId) => {
  const project = listProjects().find((p) => p.id === projectId);
  if (!project) return [];
  if (projectEngine(project) !== 'claude') return engineFor(projectId).history(projectId, project);
  if (!project.lastSessionId) return [];
  try {
    return sanitize(await getSessionMessages(project.lastSessionId, { dir: project.dir }));
  } catch {
    return [];
  }
});

// --- Permissions ---
ipcMain.on('permission:response', (_e, requestId, result) => {
  completePermissionRequest(requestId, result);
});

// --- Project terminals ---
ipcMain.handle('term:open', (_e, projectId, size) => {
  const project = listProjects().find((p) => p.id === projectId);
  if (!project) throw new Error('Project not found');
  return terminals.open(project, size);
});
ipcMain.on('term:input', (_e, projectId, data) => terminals.input(projectId, data));
ipcMain.on('term:resize', (_e, projectId, cols, rows) => terminals.resize(projectId, cols, rows));
ipcMain.handle('term:detach', (_e, projectId) => terminals.detach(projectId));

// --- Debugger ---
function debugProject(projectId) {
  const project = listProjects().find((p) => p.id === projectId);
  if (!project) throw new Error('Project not found');
  return project;
}
ipcMain.handle('debug:discoverTargets', (_e, projectId) => debugManager.discoverTargets(debugProject(projectId)));
ipcMain.handle('debug:listSources', (_e, projectId, opts = {}) => debugManager.sourceFiles(debugProject(projectId), opts));
ipcMain.handle('debug:toolchainStatus', () => debugToolchain.status());
ipcMain.handle('debug:installTool', (_e, tool) => debugToolchain.install(tool));
ipcMain.handle('debug:launch', (_e, projectId, target, opts = {}) => debugManager.launch(debugProject(projectId), target, opts));
ipcMain.handle('debug:stop', (_e, projectId) => debugManager.stop(projectId));
ipcMain.handle('debug:snapshot', (_e, projectId) => debugManager.snapshot(projectId));
ipcMain.handle('debug:command', async (_e, projectId, command, params = {}) => {
  const session = debugManager.get(projectId);
  if (!session) throw new Error('No active debug session');
  await session.command(command, params);
  return session.snapshot();
});
ipcMain.handle('debug:setBreakpoint', async (_e, projectId, file, line) => {
  return debugManager.setBreakpoint(debugProject(projectId), file, line);
});
ipcMain.handle('debug:removeBreakpoint', async (_e, projectId, breakpointId) => {
  return debugManager.removeBreakpoint(debugProject(projectId), breakpointId);
});

// --- STT (Whisper in Docker) ---
ipcMain.handle('stt:status', () => sttStatus());
ipcMain.handle('stt:start', async () => {
  await ensureService((msg) => win?.webContents.send('stt:status', msg));
  return sttStatus();
});
ipcMain.handle('stt:stop', async () => {
  await stopService();
  return sttStatus();
});
ipcMain.handle('stt:transcribe', async (_e, wavData, lang) => {
  await ensureService((msg) => win?.webContents.send('stt:status', msg));
  return transcribe(Buffer.from(new Uint8Array(wavData)), lang || 'ru');
});

// --- Dictation: PipeWire on Linux, renderer Web Audio capture on macOS ---
const dictation = new DictationManager({
  emit: (channel, payload) => win?.webContents.send(channel, payload),
  getRefiner: dictationRefiner,
  useWhisper: dictationUsesWhisper,
  getLive: dictationLive,
});
ipcMain.handle('dict:engine:get', () => getDictationEngine());
ipcMain.handle('dict:engine:set', (_e, engine) => {
  const next = setDictationEngine(engine);
  if (next === 'openai') stopService().catch((err) => console.error('[stt] stop failed:', err?.message || err));
  return next;
});
ipcMain.handle('dict:start', async (_e, lang) => {
  if (dictationUsesWhisper()) await ensureService((msg) => win?.webContents.send('stt:status', msg));
  return dictation.start(lang || 'ru', { capture: process.platform === 'darwin' ? 'renderer' : 'native' });
});
ipcMain.handle('dict:stop', () => dictation.stop());
ipcMain.on('dict:audio', (_e, samples, sampleRate) => dictation.pushAudio(samples, sampleRate));

app.whenReady().then(() => {
  watchDatadogUiRequests();
  watchExistingService().catch(() => {});
  // app:// → files from dist/renderer (prod). We resolve the URL path inside dist,
  // not letting it escape the directory.
  if (!VITE_DEV) {
    protocol.handle('app', (req) => {
      const { pathname } = new URL(req.url);
      let rel = decodeURIComponent(pathname);
      if (rel === '/' || rel === '') rel = '/index.html';
      const fp = join(RENDERER_DIST, rel);
      if (!fp.startsWith(RENDERER_DIST + sep)) return new Response('Forbidden', { status: 403 });
      return net.fetch(pathToFileURL(fp).toString());
    });
  }
  createWindow();
  startExtensions().catch((err) => console.log('[extensions] start failed:', err?.message || err));
  registerCaptureShortcuts();
  if (remoteManager.snapshot().enabled) {
    try { startRemoteStack().catch((err) => console.log('[remote] autostart failed:', err?.message || err)); }
    catch (err) { console.log('[remote] autostart failed:', err?.message || err); }
  }
  startProjectStartupScan().catch((err) => console.log('[projects] startup scan failed:', err?.message || err));
  worktreeMonitor.start();
  startProjectTaskRefresh();
  // A half-open relay socket that survived sleep looks alive but is unreachable; verify it
  // the moment the machine wakes so the phone link recovers without a manual restart.
  const wakeRelay = () => { try { remoteRelay?.wake(); } catch (err) { console.log('[remote] wake failed:', err?.message || err); } };
  powerMonitor.on('resume', wakeRelay);
  powerMonitor.on('unlock-screen', wakeRelay);
  screenshotDir();
  const screenshotCleanupTimer = setInterval(() => screenshotDir(), 60 * 60 * 1000);
  screenshotCleanupTimer.unref?.();
});

// Single cleanup path for every exit: end agent sessions (so their claude subprocesses
// terminate instead of orphaning), detach terminals, and flush pending store writes.
// Idempotent — runs at most once.
let cleanedUp = false;
function cleanup() {
  if (cleanedUp) return;
  cleanedUp = true;
  for (const ext of extensions) { try { ext.deactivate?.(); } catch (e) { console.error('[cleanup] extension:', e?.message || e); } }
  worktreeMonitor.stop();
  if (projectTaskRefreshTimer) clearInterval(projectTaskRefreshTimer);
  try { sessions.stopAll(); } catch (e) { console.error('[cleanup] stopAll:', e?.message || e); }
  try { codex.stopAll(); } catch (e) { console.error('[cleanup] codex stopAll:', e?.message || e); }
  for (const engine of Object.values(acpEngines)) engine.stopAll();
  integrations.cancelAll();
  try { debugManager.stopAll(); } catch (e) { console.error('[cleanup] debug stopAll:', e?.message || e); }
  try { topicClassifier.stop(); } catch (e) { console.error('[cleanup] topic classifier:', e?.message || e); }
  try { terminals.detachAll(); } catch (e) { console.error('[cleanup] detachAll:', e?.message || e); } // tmux sessions keep running in the background
  try { flushStore(); } catch (e) { console.error('[cleanup] flushStore:', e?.message || e); }
}

app.on('window-all-closed', () => {
  cleanup();
  app.quit();
});

// Quit triggered another way (app.quit / Cmd+Q / OS) — flush + end sessions too.
app.on('before-quit', cleanup);
app.on('will-quit', () => globalShortcut.unregisterAll());

// Termination signals (kill / OS shutdown / Ctrl+C). SIGKILL (-9) is uncatchable and will
// still orphan subprocesses — that's inherent — but graceful signals now clean up.
for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) {
  process.on(sig, () => { cleanup(); app.quit(); process.exit(0); });
}
