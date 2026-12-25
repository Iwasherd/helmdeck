import { execFile, spawn } from 'node:child_process';
import { closeSync, openSync, readSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';
import { withDeckQuestionnairePrompt } from './questionnaire.js';
import { codexPreferencePatch } from '../shared/codex-preferences.js';
import { toolResultText } from '../shared/tool-result-text.js';
import { taskMetadataCommandAllowed } from '../shared/task-metadata.js';
import { semanticReviewCommandAllowed } from '../shared/semantic-review.js';
import { mcpAuthUrlFromStderr } from '../shared/mcp-auth.js';
import {
  buildCodexInit,
  translateCodexNotification,
  approvalToolName,
  approvalInput,
  approvalResult,
  isApprovalMethod,
  isMcpConfirmation,
  dynamicToolResult,
} from './codex-translate.js';

// Codex engine driven over the `codex app-server` JSON-RPC protocol (newline-delimited).
// Public surface mirrors SessionManager so the engine bridge can dispatch by project.engine.
// Notifications/approvals are normalized to Claude-shaped events in codex-translate.js, so the
// renderer (reducer, chat ledger, permission cards) is engine-agnostic.

// Ubuntu 24.04 restricts unprivileged user namespaces (AppArmor), so codex's bubblewrap
// sandbox cannot run; we disable the OS sandbox and rely on the approval policy + permission
// cards for safety. On a host where bwrap works, switch SANDBOX to 'workspace-write'.
const SANDBOX = 'danger-full-access';
const APPROVAL = 'untrusted'; // ask before non-trivial commands → renders permission cards
const DEFAULT_CONTEXT_WINDOW = 0;
const MAX_HISTORY_MESSAGES = 300;
const MAX_HISTORY_FILE_BYTES = 16 * 1024 * 1024;
const DEFAULT_SESSION_BUCKET_BYTES = 128 * 1024 * 1024;
const AUTH_STDERR_DEDUP_MS = 60 * 1000;
const RATE_LIMITS_TTL_MS = 60 * 1000;
// A manual refresh skips the normal cache, but it must not send requests more often than this.
const RATE_LIMITS_FORCED_TTL_MS = 30 * 1000;
const exec = promisify(execFile);

export function dynamicToolsInstructions(tools = []) {
  const names = tools.map((t) => t.name).filter(Boolean);
  const debug = names.filter((name) => name.startsWith('debug_'));
  if (!debug.length) return '';
  return [
    'Helmdeck debugger tools are available in this session as Codex dynamic tools, even if tool_search does not list them.',
    'Do not conclude that Go/Node debugger tools are unavailable just because tool_search only returns platform plugins.',
    `Use these exact debugger tool names when needed: ${debug.join(', ')}.`,
    'Recommended workflow: debug_toolchain_status, debug_discover, debug_list_sources, debug_set_breakpoint, debug_launch, then debug_continue/debug_step_over/debug_step_into/debug_step_out and debug_snapshot to inspect stack frames and locals.',
    'For Go services use debug_discover to find main-package targets and debug_launch to run them through Delve. For Node/Bun targets use debug_launch to run through the inspector.',
  ].join('\n');
}

export function dynamicToolsSignature(tools = []) {
  return tools
    .map((t) => t.name)
    .filter(Boolean)
    .sort()
    .join('|');
}

export function conflictApprovalBehavior(method, params = {}) {
  const tool = approvalToolName(method);
  if (tool === 'Edit') return 'allow';
  if (tool !== 'Bash') return 'deny';
  const command = Array.isArray(params.command) ? params.command.join(' ') : String(params.command || '');
  if (!command || /[;&|`$<>\n\r]/.test(command)) return 'deny';
  return /^(?:pwd\b|ls(?:\s|$)|cat\s|head\s|tail\s|wc\s|rg\s|grep\s|sed\s+-n\b|git\s+(?:status|diff|show|log|ls-files|rev-parse)\b)/.test(command.trim())
    ? 'allow'
    : 'deny';
}

export function taskMetadataApprovalBehavior(method, params = {}) {
  if (approvalToolName(method) !== 'Bash') return 'deny';
  return taskMetadataCommandAllowed(params.command) ? 'allow' : 'deny';
}

export function semanticReviewApprovalBehavior(method, params = {}) {
  if (approvalToolName(method) !== 'Bash') return 'deny';
  return semanticReviewCommandAllowed(params.command) ? 'allow' : 'deny';
}

export function codexModelsFromCatalog(catalog) {
  const models = Array.isArray(catalog?.models) ? catalog.models : (Array.isArray(catalog) ? catalog : []);
  const serviceTiers = (m) => {
    const tiers = new Map();
    for (const tier of m.service_tiers || []) {
      const id = tier.id || tier.name || '';
      if (id) tiers.set(id, { id, name: tier.name || id });
    }
    if (tiers.size) return [...tiers.values()];
    for (const id of m.additional_speed_tiers || []) {
      if (id && !tiers.has(id)) tiers.set(id, { id, name: id[0].toUpperCase() + id.slice(1) });
    }
    return [...tiers.values()];
  };
  return models
    .filter((m) => m && (!m.visibility || m.visibility === 'list'))
    .sort((a, b) => (a.priority ?? 9999) - (b.priority ?? 9999))
    .map((m) => (typeof m === 'string'
      ? { id: m, name: m, defaultReasoning: '', supportedReasoning: [], serviceTiers: [] }
      : {
        id: m.slug || m.id || m.name || '',
        name: m.display_name || m.name || m.slug || m.id || '',
        defaultReasoning: m.default_reasoning_level || '',
        supportedReasoning: (m.supported_reasoning_levels || []).map((r) => r.effort).filter(Boolean),
        serviceTiers: serviceTiers(m),
      }))
    .filter((m) => m.id);
}

async function codexDebugModels() {
  const env = { ...process.env };
  delete env.OPENAI_API_KEY;
  const { stdout } = await exec('codex', ['debug', 'models'], { env, maxBuffer: 32_000_000, timeout: 45_000 });
  return codexModelsFromCatalog(JSON.parse(stdout || '{}'));
}

export class CodexManager {
  constructor({
    emit,
    requestPermission,
    persistThread,
    dynamicTools = [],
    makeSecureGateway,
    rolloverContext = () => '',
    sessionBucketBytes = DEFAULT_SESSION_BUCKET_BYTES,
    findSessionFile = findCodexSessionFile,
    statFile = statSync,
  }) {
    this.emit = emit;
    this.requestPermission = requestPermission; // (req) => Promise<{behavior}>
    this.persistThread = persistThread; // (projectId, threadId) => void (resume id store)
    this.makeSecureGateway = makeSecureGateway;
    this.rolloverContext = rolloverContext; // bounded text-only Helmdeck ledger
    this.sessionBucketBytes = sessionBucketBytes;
    this.findSessionFile = findSessionFile;
    this.statFile = statFile;
    this.dynamicTools = [this._questionnaireTool(), ...dynamicTools]; // deck MCP exposed to codex via item/tool/call
    this.child = null;
    this.buf = '';
    this.nextId = 1;
    this.pending = new Map(); // jsonrpc id -> { resolve, reject }
    this.sessions = new Map(); // projectId -> { threadId, model, contextWindow }
    this.startingSessions = new Map();
    this.threadListeners = new Map(); // threadId -> listener, for threads that belong to no project
    this.threadToProject = new Map(); // threadId -> projectId
    // Sub-agent threadId -> owning project, so a spawned agent's approvals reach its parent chat.
    this.subagentThreads = new Map();
    this.ready = null; // promise: initialize + auth check
    this.authMethod = null;
    this.authStderrByUrl = new Map();
    this.rateLimitsCache = null;
    this.rateLimitsCacheAt = 0;
  }

  has(projectId) { return this.sessions.has(projectId); }

  _questionnaireTool() {
    return {
      name: 'AskUserQuestion',
      description: 'Ask the user 1-3 clarifying questions before continuing when context is insufficient. Provide 2-3 options per question; Helmdeck adds a free-form Other input.',
      inputSchema: {
        type: 'object',
        properties: {
          questions: {
            type: 'array',
            minItems: 1,
            maxItems: 3,
            items: {
              type: 'object',
              properties: {
                question: { type: 'string' },
                multiSelect: { type: 'boolean' },
                options: {
                  type: 'array',
                  minItems: 2,
                  maxItems: 3,
                  items: {
                    type: 'object',
                    properties: {
                      label: { type: 'string' },
                      description: { type: 'string' },
                    },
                    required: ['label'],
                  },
                },
              },
              required: ['question', 'options'],
            },
          },
        },
        required: ['questions'],
      },
      run: async (input, projectId) => {
        const result = await this.requestPermission({
          requestId: `question:${randomUUID()}`,
          projectId,
          toolName: 'AskUserQuestion',
          input,
        });
        if (result?.behavior !== 'allow') return { text: result?.message || 'User did not answer.', error: true };
        return JSON.stringify(result.updatedInput?.answers || {}, null, 2);
      },
    };
  }

  // --- transport ---------------------------------------------------------------------
  _forwardAuthStderr(text, now = Date.now()) {
    const url = mcpAuthUrlFromStderr(text);
    if (!url) return false;
    const lastSeen = this.authStderrByUrl.get(url);
    if (lastSeen != null && now - lastSeen < AUTH_STDERR_DEDUP_MS) return false;
    this.authStderrByUrl.set(url, now);
    for (const [pid, session] of this.sessions) {
      if (!session.headless) this.emit(pid, { type: 'deck:stderr', text });
    }
    return true;
  }

  _spawn() {
    if (this.child) return;
    const env = { ...process.env };
    delete env.OPENAI_API_KEY; // subscription auth only — never an API key
    // No -c overrides: newer CLI versions reject unknown keys and exit. The sandbox and the
    // approval policy travel with every thread instead.
    const child = spawn('codex', ['app-server'], { env, stdio: ['pipe', 'pipe', 'pipe'] });
    this.child = child;
    child.stdout.on('data', (d) => this._onData(d));
    let lastError = '';
    child.stderr.on('data', (d) => {
      const text = String(d || '');
      lastError = text.match(/^Error: .+$/m)?.[0] || lastError;
      this._forwardAuthStderr(text);
    });
    child.on('exit', (code) => {
      const reason = `codex app-server exited (${code})${lastError ? `. ${lastError}` : ''}`;
      for (const [, p] of this.pending) p.reject(new Error(reason));
      this.pending.clear();
      for (const listener of [...this.threadListeners.values()]) {
        listener({ method: 'thread/realtime/error', params: { message: reason } });
      }
      for (const [pid, session] of this.sessions) {
        session.resolveCompletion?.({ status: 'failed', error: { message: reason } });
        if (session.headless) continue;
        this.emit(pid, { type: 'deck:error', error: reason });
      }
      this.child = null;
      this.sessions.clear();
      this.threadToProject.clear();
      this.ready = null;
    });
    child.on('error', (err) => {
      for (const pid of this.sessions.keys()) {
        this.emit(pid, { type: 'deck:error', error: `codex app-server failed to start: ${err.message}` });
      }
    });
  }

  _onData(chunk) {
    this.buf += chunk.toString('utf8');
    let nl;
    while ((nl = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, nl).trim();
      this.buf = this.buf.slice(nl + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { continue; }
      this._dispatch(msg);
    }
  }

  _request(method, params) {
    this._spawn();
    const id = this.nextId++;
    const payload = JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n';
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      try { this.child.stdin.write(payload); }
      catch (e) { this.pending.delete(id); reject(e); }
    });
  }

  _reply(id, result) {
    try { this.child?.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\n'); }
    catch { /* child gone */ }
  }

  _dispatch(msg) {
    if (msg.id != null && (msg.result !== undefined || msg.error !== undefined) && this.pending.has(msg.id)) {
      const p = this.pending.get(msg.id);
      this.pending.delete(msg.id);
      if (msg.error) p.reject(Object.assign(new Error(msg.error.message || JSON.stringify(msg.error)), { code: msg.error.code }));
      else p.resolve(msg.result);
      return;
    }
    if (msg.id != null && msg.method) { this._onServerRequest(msg); return; }
    if (msg.method) this._onNotification(msg);
  }

  _onNotification(note) {
    if (note.method === 'account/rateLimits/updated') {
      // The notification may contain only one changed bucket. Invalidate the complete
      // snapshot so the next dashboard poll reads all limit ids atomically.
      this.rateLimitsCache = null;
      this.rateLimitsCacheAt = 0;
      return;
    }
    const threadId = note.params?.threadId || note.params?.thread?.id;
    this.threadListeners.get(threadId)?.(note);
    const projectId = threadId ? this.threadToProject.get(threadId) : null;
    if (!projectId) return; // global / unrelated notifications
    const sess = this.sessions.get(projectId);
    if (!sess) return;
    if (note.method === 'turn/started') sess.activeTurnId = note.params?.turn?.id || null;
    if (note.method === 'thread/tokenUsage/updated' && note.params?.tokenUsage) {
      sess.tokenUsage = note.params.tokenUsage;
      if (note.params.tokenUsage.modelContextWindow) {
        sess.contextWindow = note.params.tokenUsage.modelContextWindow;
      }
    }
    const events = translateCodexNotification(note, { model: sess.model });
    if (sess.headless) {
      if (note.method === 'item/completed') {
        for (const event of events) {
          if (event.type !== 'assistant') continue;
          for (const block of event.message?.content || []) {
            if (block.type === 'text' && block.text) sess.outputParts.push(block.text);
          }
        }
      }
      if (note.method === 'turn/completed') {
        sess.activeTurnId = null;
        sess.completed = true;
        sess.resolveCompletion?.({
          ...(note.params?.turn || {}),
          output: sess.outputParts.join('\n').trim(),
        });
      }
      return;
    }
    if (note.method === 'turn/completed') sess.activeTurnId = null;
    for (const ev of events) this.emit(projectId, ev);
  }

  async _onServerRequest(msg) {
    const { id, method, params } = msg;
    if (method === 'item/tool/call') { this._onToolCall(id, params); return; } // deck dynamic tool
    if (!isApprovalMethod(method)) { this._reply(id, {}); return; } // other tool-input requests are not supported yet
    const threadId = params?.threadId;
    const known = threadId && this.threadToProject.get(threadId);
    const owner = known ? { projectId: known, agent: '' } : (threadId ? await this._threadOwner(threadId) : null);
    const projectId = owner?.projectId;
    if (!projectId) { this._reply(id, approvalResult(method, 'deny')); return; }
    const session = this.sessions.get(projectId);
    const toolName = approvalToolName(method);
    const input = approvalInput(method, params);
    const guardedName = method === 'mcpServer/elicitation/request' ? `mcp__${params.serverName}` : toolName;
    if (session?.gateway?.checkTool(guardedName, input)) {
      this._reply(id, approvalResult(method, 'deny', params));
      return;
    }
    if (method === 'mcpServer/elicitation/request' && !isMcpConfirmation(params)) {
      this.emit(projectId, {
        type: 'deck:error',
        error: `MCP server ${params?.serverName || 'unknown'} requested a form that Helmdeck cannot display yet. The request was declined.`,
      });
      this._reply(id, approvalResult(method, 'deny', params));
      return;
    }
    if (session?.project?.restrictedToolPrefix) {
      this._reply(id, approvalResult(method, 'deny'));
      return;
    }
    if (session?.headless) {
      this._reply(id, approvalResult(method, session.approvalBehavior?.(method, params) || 'deny', params));
      return;
    }
    let behavior = 'deny';
    try {
      const res = await this.requestPermission({
        requestId: `codex:${id}`,
        projectId,
        toolName,
        input,
        ...(method === 'mcpServer/elicitation/request' ? { decisionReason: `Confirmation requested by MCP server ${params.serverName}` } : {}),
        ...(owner.agent && method !== 'mcpServer/elicitation/request' ? { decisionReason: `Requested by sub-agent ${owner.agent}` } : {}),
      });
      behavior = res?.behavior === 'allow' ? 'allow' : 'deny';
    } catch { behavior = 'deny'; }
    this._reply(id, approvalResult(method, behavior, params));
  }

  // Resolves a thread to its Helmdeck project, following sub-agent threads up to the session
  // that spawned them. Codex reports the parent only via thread/read, so look it up once.
  async _threadOwner(threadId, depth = 0) {
    const projectId = this.threadToProject.get(threadId);
    if (projectId) return { projectId, agent: '' };
    if (this.subagentThreads.has(threadId)) return this.subagentThreads.get(threadId);
    if (depth > 4) return null;
    let thread;
    try { thread = (await this._request('thread/read', { threadId }))?.thread; } catch { return null; }
    const parentId = thread?.parentThreadId || thread?.source?.subAgent?.thread_spawn?.parent_thread_id;
    const parent = parentId ? await this._threadOwner(parentId, depth + 1) : null;
    if (!parent) return null;
    const owner = { projectId: parent.projectId, agent: thread.agentNickname || thread.agentRole || thread.source?.subAgent?.thread_spawn?.agent_path || 'agent' };
    this.subagentThreads.set(threadId, owner);
    return owner;
  }

  _onToolCall(id, params = {}) {
    const projectId = params.threadId ? this.threadToProject.get(params.threadId) : null;
    const session = projectId ? this.sessions.get(projectId) : null;
    const tool = (session?.tools ?? this.dynamicTools).find((t) => t.name === params.tool);
    const restricted = session?.project?.restrictedToolPrefix;
    if (restricted && !params.tool?.startsWith(restricted)) {
      this._reply(id, dynamicToolResult({ text: 'Tool is unavailable in this restricted session.', error: true }));
      return;
    }
    if (!tool || !projectId) {
      this._reply(id, dynamicToolResult({ text: `Tool "${params.tool}" is not available.`, error: true }));
      return;
    }
    const args = params.arguments || {};
    Promise.resolve()
      .then(() => session?.gateway?.checkTool(tool.name, args))
      .then((denial) => denial ? { text: denial.message, error: true } : tool.run(args, projectId))
      .then((out) => this._reply(id, dynamicToolResult(out)))
      .catch((e) => this._reply(id, dynamicToolResult({ text: `Tool error: ${e?.message || e}`, error: true })));
  }

  async _ensureReady() {
    this._spawn();
    if (!this.ready) {
      this.ready = this._request('initialize', {
        clientInfo: { name: 'deck', title: 'Helmdeck', version: '0.1.0' },
        // experimentalApi is required to register dynamicTools on thread/start.
        capabilities: { experimentalApi: true, requestAttestation: false },
      }).then(() => this._checkAuth());
    }
    return this.ready;
  }

  async request(method, params) {
    await this._ensureReady();
    return this._request(method, params);
  }

  onThread(threadId, listener) {
    this.threadListeners.set(threadId, listener);
    return () => this.threadListeners.delete(threadId);
  }

  async _checkAuth() {
    try {
      const st = await this._request('getAuthStatus', { includeToken: false, refreshToken: false });
      this.authMethod = st?.authMethod || null;
    } catch { this.authMethod = null; }
  }

  _bucketState(threadId) {
    return codexSessionBucketState(threadId, {
      maxBytes: this.sessionBucketBytes,
      findSessionFile: this.findSessionFile,
      statFile: this.statFile,
    });
  }

  _rolloverInstructions(projectId, bucket, toolsChanged = false) {
    const transcript = String(this.rolloverContext?.(projectId) || '').trim();
    return [
      '[Codex session bucket rollover]',
      toolsChanged
        ? 'Helmdeck started a new Codex thread to update the secure gateway tools.'
        : `The previous Codex thread log reached ${bucket.bytes} bytes and was closed before it could grow without bound.`,
      'Continue from the bounded text-only Helmdeck transcript below. Images are intentionally not embedded again; use their existing textual descriptions.',
      transcript,
    ].filter(Boolean).join('\n\n');
  }

  // Tools registered later (by extensions); they apply to sessions started afterwards.
  addDynamicTools(tools = []) {
    this.dynamicTools.push(...tools);
  }

  _projectTools(project, gateway) {
    if (project.restrictedToolPrefix) return this.dynamicTools.filter((tool) => tool.name.startsWith(project.restrictedToolPrefix));
    return [...this.dynamicTools, ...(gateway?.codexTools ?? [])];
  }

  _threadParams(project, {
    model = '',
    systemPrompt = '',
    rolloverInstructions = '',
    gateway,
    tools = this._projectTools(project, gateway),
  } = {}) {
    const developerInstructions = [
      // A restricted session (driven by an extension) uses only its own tools; fanning out subagents adds latency and rate-limit pressure.
      withDeckQuestionnairePrompt(systemPrompt, { delegation: !project.restrictedToolPrefix }),
      rolloverInstructions,
      gateway?.prompt,
      dynamicToolsInstructions(tools),
    ].filter(Boolean).join('\n\n');
    return {
      cwd: project.dir,
      approvalPolicy: project.restrictedToolPrefix ? 'never' : APPROVAL,
      sandbox: project.restrictedToolPrefix ? 'read-only' : SANDBOX,
      ...(gateway ? { config: { mcp_servers: { datadog: { enabled: false } } } } : {}),
      ...(model ? { model } : {}),
      ...(project.codexServiceTier ? { serviceTier: project.codexServiceTier } : {}),
      ...(developerInstructions ? { developerInstructions } : {}),
      ...(tools.length
        ? { dynamicTools: tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) }
        : {}),
    };
  }

  async _rolloverSession(projectId, bucket) {
    const sess = this.sessions.get(projectId);
    if (!sess) throw new Error('Codex session is not running');
    if (sess.rolloverPromise) {
      await sess.rolloverPromise;
      return this.sessions.get(projectId);
    }
    sess.rolloverPromise = (async () => {
      const previousThreadId = sess.threadId;
      const params = this._threadParams(sess.project, {
        model: sess.model,
        systemPrompt: sess.systemPrompt,
        gateway: sess.gateway,
        tools: sess.tools,
        rolloverInstructions: this._rolloverInstructions(projectId, bucket),
      });
      const res = await this._request('thread/start', params);
      const threadId = res?.thread?.id;
      if (!threadId) throw new Error('Codex did not return a thread id for the new session bucket');
      this.threadToProject.delete(previousThreadId);
      this.threadToProject.set(threadId, projectId);
      sess.threadId = threadId;
      sess.contextWindow = DEFAULT_CONTEXT_WINDOW;
      delete sess.tokenUsage;
      sess.project.lastCodexThreadId = threadId;
      this.persistThread?.(projectId, threadId, sess.toolSignature);
      this._request('thread/unsubscribe', { threadId: previousThreadId }).catch(() => {});
      console.log('[codex] session bucket rollover', JSON.stringify({
        projectId,
        previousThreadId,
        threadId,
        bytes: bucket.bytes,
        limitBytes: bucket.maxBytes,
      }));
      this.emit(projectId, buildCodexInit({
        threadId,
        cwd: sess.project.dir,
        model: sess.model,
        contextWindow: DEFAULT_CONTEXT_WINDOW,
        tools: (sess.tools ?? this.dynamicTools).map((t) => t.name),
      }));
    })();
    try {
      await sess.rolloverPromise;
    } finally {
      delete sess.rolloverPromise;
    }
    return sess;
  }

  async _maybeRolloverSession(projectId) {
    const sess = this.sessions.get(projectId);
    if (!sess?.threadId) return sess;
    const bucket = this._bucketState(sess.threadId);
    if (!bucket.rollover) return sess;
    return this._rolloverSession(projectId, bucket);
  }

  // --- public API (mirror of SessionManager) -----------------------------------------
  async runOneShot(project, {
    cwd = project.dir,
    prompt,
    input = toUserInput(prompt),
    thread = {}, // extra thread/start parameters
    model = '',
    developerInstructions = '',
    effort,
    serviceTier,
    approvalBehavior = conflictApprovalBehavior,
    idPrefix = 'oneshot',
    timeoutMs = 10 * 60_000,
  } = {}) {
    await this._ensureReady();
    const projectId = `${idPrefix}:${project.id}:${randomUUID()}`;
    const selectedModel = model || project.codexModel || '';
    const selectedEffort = effort !== undefined ? effort : (project.codexEffort || '');
    const selectedServiceTier = serviceTier !== undefined ? serviceTier : (project.codexServiceTier || '');
    const started = await this._request('thread/start', {
      cwd,
      approvalPolicy: 'untrusted',
      sandbox: SANDBOX,
      ...(selectedModel ? { model: selectedModel } : {}),
      ...(selectedServiceTier ? { serviceTier: selectedServiceTier } : {}),
      ...(developerInstructions ? { developerInstructions } : {}),
      ...thread,
    });
    const threadId = started?.thread?.id;
    if (!threadId) throw new Error('Codex one-shot agent did not create a thread');

    let resolveCompletion;
    const completion = new Promise((resolve) => {
      resolveCompletion = resolve;
    });
    const session = {
      threadId,
      model: started?.model || selectedModel,
      effort: selectedEffort,
      serviceTier: selectedServiceTier,
      activeTurnId: null,
      headless: true,
      approvalBehavior,
      outputParts: [],
      resolveCompletion,
    };
    this.sessions.set(projectId, session);
    this.threadToProject.set(threadId, projectId);
    const timeout = new Promise((_, reject) => {
      const timer = setTimeout(() => reject(new Error('Codex one-shot agent timed out')), timeoutMs);
      timer.unref?.();
      session.timeout = timer;
    });

    try {
      const turn = await this._request('turn/start', {
        threadId,
        input,
        ...(session.model ? { model: session.model } : {}),
        ...(session.effort ? { effort: session.effort } : {}),
        ...(session.serviceTier ? { serviceTier: session.serviceTier } : {}),
      });
      if (!session.completed) session.activeTurnId = turn?.turn?.id || session.activeTurnId;
      const completed = await Promise.race([completion, timeout]);
      if (completed?.status && completed.status !== 'completed') {
        throw new Error(completed.error?.message || `Codex one-shot agent ${completed.status}`);
      }
      return completed;
    } finally {
      clearTimeout(session.timeout);
      if (session.activeTurnId) {
        await this._request('turn/interrupt', { threadId }).catch(() => {});
      }
      this.stop(projectId);
    }
  }

  async start(project, { resume = false, model = '', systemPrompt = '' } = {}) {
    const existing = this.sessions.get(project.id);
    if (existing) return { resumed: true, rolledOver: false, threadId: existing.threadId };
    const pending = this.startingSessions.get(project.id);
    if (pending) return pending;
    const starting = this._startSession(project, { resume, model, systemPrompt });
    this.startingSessions.set(project.id, starting);
    try {
      return await starting;
    } finally {
      this.startingSessions.delete(project.id);
    }
  }

  async _startSession(project, { resume, model, systemPrompt }) {
    await this._ensureReady();
    if (this.authMethod && this.authMethod !== 'chatgpt') {
      this.emit(project.id, {
        type: 'deck:stderr',
        text: 'Codex is not signed in with a ChatGPT subscription. Run `codex login` (do not set OPENAI_API_KEY).',
      });
    }
    const mdl = model || project.codexModel || '';
    const gateway = project.restrictedToolPrefix ? null : this.makeSecureGateway?.(project);
    const tools = this._projectTools(project, gateway);
    const toolSignature = dynamicToolsSignature(tools);
    // A resumed thread keeps its persisted dynamic tools. Adding Helmdeck tools must
    // never replace the conversation with an empty thread.
    const resumeCandidate = !!(resume && project.lastCodexThreadId);
    const bucket = resumeCandidate ? this._bucketState(project.lastCodexThreadId) : null;
    const savedNames = (project.codexToolSignature || '').split('|');
    const secureToolsChanged = resumeCandidate && ['secure_sql', 'secure_logs'].some((name) =>
      savedNames.includes(name) !== tools.some((tool) => tool.name === name),
    );
    const rolledOver = !!bucket?.rollover || secureToolsChanged;
    const canResume = resumeCandidate && !rolledOver;
    const params = this._threadParams(project, {
      model: mdl,
      systemPrompt,
      gateway,
      tools,
      rolloverInstructions: rolledOver ? this._rolloverInstructions(project.id, bucket, secureToolsChanged) : '',
    });
    let res;
    let forked = false;
    try {
      // dynamicTools is supported by thread/start only; resume restores the tools
      // from the original thread alongside its conversation history.
      const { dynamicTools, ...resumeParams } = params;
      if (canResume) {
        const threadId = project.lastCodexThreadId;
        const request = { threadId, ...resumeParams };
        try {
          res = await this._request('thread/resume', request);
        } catch (error) {
          if (error.code !== -32600 || error.message !== `thread ${threadId} already has an active writer`) throw error;
          res = await this._request('thread/fork', request);
          if (res?.thread?.id === threadId) throw new Error('Codex did not return a separate recovery thread');
          forked = true;
        }
      } else {
        res = await this._request('thread/start', params);
      }
      if (!res?.thread?.id) throw new Error('Codex did not return a thread id');
    } catch (e) {
      const error = canResume
        ? new Error(`Could not restore Codex thread ${project.lastCodexThreadId}. The saved conversation was kept. ${e.message || e}`)
        : e;
      this.emit(project.id, { type: 'deck:error', error: String(error.message || error) });
      throw error;
    }
    const thread = res?.thread || {};
    const threadId = thread.id;
    const resolvedModel = res?.model || mdl || '';
    const activeToolSignature = canResume ? (project.codexToolSignature || '') : toolSignature;
    this.sessions.set(project.id, {
      threadId,
      model: resolvedModel,
      contextWindow: DEFAULT_CONTEXT_WINDOW,
      effort: project.codexEffort || '',
      serviceTier: project.codexServiceTier || '',
      project: { ...project, lastCodexThreadId: threadId },
      systemPrompt,
      toolSignature: activeToolSignature,
      gateway,
      tools,
    });
    if (threadId) {
      this.threadToProject.set(threadId, project.id);
      this.persistThread?.(project.id, threadId, activeToolSignature);
    }
    this.emit(project.id, buildCodexInit({
      threadId, cwd: project.dir, model: resolvedModel, contextWindow: DEFAULT_CONTEXT_WINDOW,
      tools: canResume ? activeToolSignature.split('|').filter(Boolean) : tools.map((t) => t.name),
    }));
    if (forked) {
      console.info('[codex] recovered a busy conversation', { projectId: project.id, previousThreadId: project.lastCodexThreadId, threadId });
    }
    if (rolledOver) {
      console.log('[codex] oversized session started in a new bucket', JSON.stringify({
        projectId: project.id,
        previousThreadId: project.lastCodexThreadId,
        threadId,
        bytes: bucket.bytes,
        limitBytes: bucket.maxBytes,
      }));
    }
    return { resumed: canResume, rolledOver, threadId };
  }

  // content: string or Claude-style block array → codex UserInput[].
  async send(projectId, content) {
    try {
      const sess = await this._maybeRolloverSession(projectId);
      if (!sess) throw new Error('Codex session is not running');
      const result = await this._request('turn/start', {
        threadId: sess.threadId,
        input: toUserInput(content),
        ...(sess.model ? { model: sess.model } : {}),
        ...(sess.effort ? { effort: sess.effort } : {}),
        ...(sess.serviceTier ? { serviceTier: sess.serviceTier } : {}),
      });
      if (this.sessions.get(projectId) === sess && result?.turn?.id) sess.activeTurnId = result.turn.id;
      return result;
    } catch (e) {
      this.emit(projectId, { type: 'deck:error', error: String(e.message || e) });
      throw e;
    }
  }

  async steer(projectId, content) {
    const sess = this.sessions.get(projectId);
    if (!sess) throw new Error('Codex session is not running');
    if (!sess.activeTurnId) return this.send(projectId, content);
    return this._request('turn/steer', {
      threadId: sess.threadId,
      expectedTurnId: sess.activeTurnId,
      input: toUserInput(content),
    });
  }

  async interrupt(projectId) {
    const sess = this.sessions.get(projectId);
    if (!sess) {
      this.emit(projectId, { type: 'deck:closed' });
      return;
    }
    if (!sess.activeTurnId) {
      this.emit(projectId, { type: 'result', subtype: 'interrupted' });
      return;
    }
    await this._request('turn/interrupt', { threadId: sess.threadId, turnId: sess.activeTurnId });
  }

  stop(projectId) {
    const sess = this.sessions.get(projectId);
    if (!sess) return;
    if (sess.headless && !sess.completed) {
      sess.resolveCompletion?.({ status: 'interrupted', error: { message: 'Codex one-shot agent stopped' } });
    }
    this.sessions.delete(projectId);
    for (const [threadId, owner] of this.subagentThreads) {
      if (owner.projectId === projectId) this.subagentThreads.delete(threadId);
    }
    if (sess.threadId) {
      this.threadToProject.delete(sess.threadId);
      this._request('thread/unsubscribe', { threadId: sess.threadId }).catch(() => {});
    }
  }

  stopAll() {
    for (const pid of [...this.sessions.keys()]) this.stop(pid);
    if (this.child) { try { this.child.kill(); } catch { /* ignore */ } }
  }

  async setModel(projectId, model) {
    const sess = this.sessions.get(projectId);
    if (sess) { sess.model = model || ''; return true; }
    return false;
  }

  applyPreferences(source) {
    const patch = codexPreferencePatch(source);
    for (const sess of this.sessions.values()) {
      if ('codexModel' in patch) sess.model = patch.codexModel;
      if ('codexEffort' in patch) sess.effort = patch.codexEffort;
      if ('codexServiceTier' in patch) sess.serviceTier = patch.codexServiceTier;
    }
  }

  // Reasoning effort applied to the next (and subsequent) turn/start.
  async setEffort(projectId, effort) {
    const sess = this.sessions.get(projectId);
    if (sess) { sess.effort = effort || ''; return true; }
    return false;
  }

  async setServiceTier(projectId, serviceTier) {
    const sess = this.sessions.get(projectId);
    if (sess) { sess.serviceTier = serviceTier || ''; return true; }
    return false;
  }

  async history(_projectId, project = {}) {
    const file = findCodexSessionFile(project.lastCodexThreadId);
    if (!file) return [];
    try {
      return codexHistoryFromJsonl(readCodexHistoryTail(file), {
        model: project.codexModel || project.lastModel || '',
      });
    } catch {
      return [];
    }
  }

  // Available codex models, for the engine/model picker.
  async listModels() {
    try { return await codexDebugModels(); } catch { return []; }
  }

  async authStatus() {
    await this._ensureReady().catch(() => {});
    return { authMethod: this.authMethod || null };
  }

  // Account-wide and intentionally independent of a running project/session. This is
  // a control-plane request and does not start a model turn or consume model tokens.
  async rateLimits({ force = false, now = () => Date.now() } = {}) {
    const currentTime = Number(now());
    if (this.rateLimitsCache && currentTime - this.rateLimitsCacheAt < (force ? RATE_LIMITS_FORCED_TTL_MS : RATE_LIMITS_TTL_MS)) {
      return this.rateLimitsCache;
    }
    await this._ensureReady();
    const result = await this._request('account/rateLimits/read', {});
    this.rateLimitsCache = result;
    this.rateLimitsCacheAt = currentTime;
    return result;
  }

  async status(projectId) {
    const sess = this.sessions.get(projectId);
    if (!sess) throw new Error('Codex session is not running');
    const rateLimits = await this.rateLimits();
    return {
      threadId: sess.threadId || '',
      model: sess.model || '',
      contextWindow: sess.contextWindow || 0,
      tokenUsage: sess.tokenUsage || null,
      rateLimits,
    };
  }

  // No-ops so the engine bridge can call the same surface as SessionManager.
  async mcpStatus() { return []; }
  async mcpReconnect() {}
  async mcpToggle() {}
  async applyExcludes() {}
  async stopTask() {}
}

export function findCodexSessionFile(threadId, root = join(homedir(), '.codex', 'sessions')) {
  if (!threadId) return null;
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop();
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const ent of entries) {
      const p = join(dir, ent.name);
      if (ent.isDirectory()) stack.push(p);
      else if (ent.isFile() && ent.name.endsWith('.jsonl') && ent.name.includes(threadId)) return p;
    }
  }
  return null;
}

export function codexSessionBucketState(threadId, {
  maxBytes = DEFAULT_SESSION_BUCKET_BYTES,
  findSessionFile = findCodexSessionFile,
  statFile = statSync,
} = {}) {
  if (!threadId || !(maxBytes > 0)) {
    return { rollover: false, file: null, bytes: 0, maxBytes };
  }
  try {
    const file = findSessionFile(threadId);
    if (!file) return { rollover: false, file: null, bytes: 0, maxBytes };
    const bytes = Number(statFile(file).size || 0);
    return { rollover: bytes >= maxBytes, file, bytes, maxBytes };
  } catch {
    return { rollover: false, file: null, bytes: 0, maxBytes };
  }
}

export function readCodexHistoryTail(file, maxBytes = MAX_HISTORY_FILE_BYTES) {
  const size = statSync(file).size;
  const bytes = Math.min(size, Math.max(1, Math.trunc(maxBytes)));
  const start = size - bytes;
  const buffer = Buffer.allocUnsafe(bytes);
  const fd = openSync(file, 'r');
  let offset = 0;
  try {
    while (offset < bytes) {
      const read = readSync(fd, buffer, offset, bytes - offset, start + offset);
      if (!read) break;
      offset += read;
    }
  } finally {
    closeSync(fd);
  }
  let text = buffer.subarray(0, offset).toString('utf8');
  // A tail read can begin in the middle of a very large JSONL record. Discard
  // that partial record so JSON.parse never has to inspect an arbitrary prefix.
  if (start > 0) {
    const newline = text.indexOf('\n');
    text = newline >= 0 ? text.slice(newline + 1) : '';
  }
  return text;
}

export function codexHistoryFromJsonl(text, { model = '' } = {}) {
  const rows = [];
  const out = [];
  const explicitToolResults = new Set();

  for (const line of String(text || '').split('\n')) {
    if (!line.trim()) continue;
    let row;
    try { row = JSON.parse(line); } catch { continue; }
    rows.push(row);
    const p = row.payload || {};
    if (row.type === 'response_item'
      && (p.type === 'function_call_output' || p.type === 'custom_tool_call_output')
      && (p.call_id || p.id)) {
      explicitToolResults.add(p.call_id || p.id);
    }
  }

  const seenToolCalls = new Set();
  const seenToolResults = new Set();
  const emitToolUse = (id, name, input) => {
    if (!id || seenToolCalls.has(id)) return;
    seenToolCalls.add(id);
    out.push({
      type: 'assistant',
      message: { model, content: [{ type: 'tool_use', id, name: name || 'tool', input: input || {} }] },
    });
  };
  const emitToolResult = (id, content, isError = false) => {
    if (!id || seenToolResults.has(id)) return;
    seenToolResults.add(id);
    out.push({
      type: 'user',
      message: { content: [{ type: 'tool_result', tool_use_id: id, content: toolResultText(content), is_error: !!isError }] },
    });
  };

  for (const row of rows) {
    const p = row.payload || {};
    if (row.type === 'response_item') {
      if (p.type === 'message') {
        if (p.role !== 'user' && p.role !== 'assistant') continue;
        const body = messageText(p.content);
        if (!body.trim() || hiddenCodexPrompt(body)) continue;
        if (p.role === 'user') {
          out.push({ type: 'user', message: { content: body } });
        } else {
          out.push({ type: 'assistant', message: { model, content: [{ type: 'text', text: body }] } });
        }
      } else if (p.type === 'function_call') {
        emitToolUse(p.call_id || p.id, p.name, parseToolArguments(p.arguments));
      } else if (p.type === 'function_call_output') {
        emitToolResult(p.call_id || p.id, p.output, toolOutputIsError(p));
      } else if (p.type === 'custom_tool_call') {
        emitToolUse(p.call_id || p.id, p.name, customToolInput(p));
      } else if (p.type === 'custom_tool_call_output') {
        emitToolResult(p.call_id || p.id, p.output, toolOutputIsError(p));
      }
    } else if (row.type === 'event_msg' && p.type === 'patch_apply_end' && !explicitToolResults.has(p.call_id)) {
      emitToolResult(p.call_id, patchApplyOutput(p), !p.success);
    } else if (row.type === 'event_msg' && p.type === 'token_count') {
      const usage = codexTokenCountUsage(p);
      if (usage) {
        out.push({
          type: 'assistant',
          message: {
            model,
            content: [],
            ...(usage.modelContextWindow ? { modelContextWindow: usage.modelContextWindow } : {}),
            usage: usage.usage,
          },
        });
      }
    }
  }
  return out.slice(-MAX_HISTORY_MESSAGES);
}

function codexTokenCountUsage(p) {
  const last = p?.info?.last_token_usage || {};
  const input = Number(last.input_tokens || 0);
  const cachedInput = Number(last.cached_input_tokens || 0);
  const output = Number(last.output_tokens || 0);
  const total = Number(last.total_tokens || 0);
  if (!(total || input + output)) return null;
  const win = Number(p?.info?.model_context_window || 0);
  return {
    modelContextWindow: win > 1000 ? win : 0,
    usage: {
      input_tokens: input,
      cached_input_tokens: cachedInput,
      cache_read_input_tokens: 0,
      output_tokens: output,
      ...(total ? { total_tokens: total } : {}),
      ...(win > 1000 ? { model_context_window: win } : {}),
    },
  };
}

function parseToolArguments(args) {
  if (args && typeof args === 'object') return args;
  if (typeof args !== 'string' || !args.trim()) return {};
  try {
    const parsed = JSON.parse(args);
    return parsed && typeof parsed === 'object' ? parsed : { arguments: parsed };
  } catch {
    return { arguments: args };
  }
}

function customToolInput(p) {
  if (p.input && typeof p.input === 'object') return p.input;
  if (typeof p.input === 'string') {
    const parsed = parseToolArguments(p.input);
    if (Object.keys(parsed).length && !('arguments' in parsed)) return parsed;
    return { input: p.input };
  }
  return {};
}

function toolOutputIsError(p) {
  if (p.is_error != null) return !!p.is_error;
  if (p.success != null) return !p.success;
  return p.status === 'failed' || p.status === 'error';
}

function patchApplyOutput(p) {
  const parts = [];
  if (p.stdout) parts.push(String(p.stdout));
  if (p.stderr) parts.push(String(p.stderr));
  if (Array.isArray(p.changes) && p.changes.length) {
    parts.push(JSON.stringify({ changes: p.changes }, null, 2));
  }
  return parts.join('\n').trim();
}

function messageText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((b) => {
      if (!b || typeof b !== 'object') return '';
      if (b.type === 'input_text' || b.type === 'output_text' || b.type === 'text') return b.text || '';
      return '';
    })
    .filter(Boolean)
    .join('\n\n');
}

function hiddenCodexPrompt(text) {
  const s = String(text || '').trimStart();
  return s.startsWith('<environment_context>')
    || s.startsWith('[Engine handoff:')
    || s.includes('You now have the full prior context above. Reply with a one-line acknowledgement');
}

function toUserInput(content) {
  if (typeof content === 'string') return [{ type: 'text', text: content, text_elements: [] }];
  if (!Array.isArray(content)) return [{ type: 'text', text: String(content ?? ''), text_elements: [] }];
  const out = [];
  for (const b of content) {
    if (!b) continue;
    if (b.type === 'text') out.push({ type: 'text', text: b.text || '', text_elements: [] });
    else if (b.type === 'image' && b.source?.data) {
      out.push({ type: 'image', url: `data:${b.source.media_type};base64,${b.source.data}` });
    }
    // documents / tool_result blocks are Claude-specific — skipped for codex in v1
  }
  if (!out.length) out.push({ type: 'text', text: '', text_elements: [] });
  return out;
}
