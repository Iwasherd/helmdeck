// Agent engines that speak the Agent Client Protocol (ACP) over stdio: Grok Build and
// Google Antigravity. Helmdeck starts the official CLI and never touches its credentials;
// the CLI uses the subscription the user signed in with (see integrations.js).
import { spawn as nodeSpawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { engineLabel } from '../shared/engines.js';
import { DECK_TASK_BOARD_PROMPT } from './questionnaire.js';
import { AGENT_RUNTIMES, agentEnv, which } from './agent-updates.js';
import { acpModels, acpPermissionOutcome, acpPrompt, createAcpTranslator } from './acp-translate.js';

const AUTH_REQUIRED = -32000;
const METHOD_NOT_FOUND = -32601;

// The API key variables are removed: these engines use the subscription only.
export const ACP_RUNTIMES = {
  grok: { args: ['agent', 'stdio'], apiKeys: ['XAI_API_KEY'] },
  google: { args: ['acp'], apiKeys: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'] },
};

export function subscriptionEnv(engine) {
  const env = agentEnv();
  for (const key of ACP_RUNTIMES[engine]?.apiKeys || []) delete env[key];
  return env;
}

export function acpSessionKey(engine) {
  return engine === 'grok' ? 'lastGrokSessionId' : 'lastGoogleSessionId';
}

// JSON-RPC 2.0, one message per line.
class Connection {
  constructor(child, { onRequest, onNotification }) {
    this.child = child;
    this.pending = new Map();
    this.nextId = 1;
    this.onRequest = onRequest;
    this.onNotification = onNotification;
    let buffer = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      buffer += chunk;
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const line of lines) this._receive(line);
    });
    child.stdin.on('error', () => { /* reported by the exit handler */ });
  }

  _write(message) {
    this.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  }

  _receive(line) {
    let message;
    try { message = JSON.parse(line); } catch { return; }
    if (message.method && message.id != null) {
      Promise.resolve()
        .then(() => this.onRequest(message.method, message.params || {}))
        .then((result) => this._write({ id: message.id, result }))
        .catch((error) => this._write({ id: message.id, error: { code: error.code || -32603, message: error.message } }));
    } else if (message.method) {
      this.onNotification(message.method, message.params || {});
    } else if (this.pending.has(message.id)) {
      const { resolve, reject } = this.pending.get(message.id);
      this.pending.delete(message.id);
      if (message.error) reject(Object.assign(new Error(message.error.message || 'Agent error'), { code: message.error.code }));
      else resolve(message.result || {});
    }
  }

  request(method, params) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this._write({ id, method, params });
    });
  }

  notify(method, params) {
    this._write({ method, params });
  }

  close(error) {
    for (const { reject } of this.pending.values()) reject(error);
    this.pending.clear();
  }
}

async function initialize(connection) {
  const init = await connection.request('initialize', {
    protocolVersion: 1,
    clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
    clientInfo: { name: 'helmdeck', title: 'Helmdeck', version: '1' },
  });
  if (!init.authMethods?.some((method) => method.id === 'cached_token')) return { signedIn: false };
  const auth = await connection.request('authenticate', { methodId: 'cached_token', _meta: { headless: true } });
  return { signedIn: true, plan: auth._meta?.subscription_tier || '' };
}

// Asks the Grok CLI about the account; no model turn runs.
async function askGrok(path, ask, { spawn = nodeSpawn, timeoutMs = 30_000 } = {}) {
  const child = spawn(path, ACP_RUNTIMES.grok.args, { env: subscriptionEnv('grok'), stdio: ['pipe', 'pipe', 'ignore'] });
  const connection = new Connection(child, { onRequest: () => ({}), onNotification: () => {} });
  const timer = setTimeout(() => connection.close(new Error('Grok did not answer in time')), timeoutMs);
  child.on('error', (error) => connection.close(error));
  child.on('exit', () => connection.close(new Error('Grok stopped during the check')));
  try {
    return await ask(connection);
  } finally {
    clearTimeout(timer);
    child.kill();
  }
}

// The plan of the signed-in Grok account. The CLI has no command for it.
export const grokAccount = (path, options) => askGrok(path, initialize, options);

const GROK_LIMITS_TTL_MS = 5 * 60 * 1000; // each request starts the CLI, and the window is a week
const GROK_LIMITS_FORCED_TTL_MS = 30 * 1000;

// Returns ({ force }) => the data of the CLI's /usage screen, or null without a Grok sign-in.
// `grok usage` cannot print it yet, so this uses the extension method behind that screen.
export function createGrokLimits({ findBinary = which, spawn = nodeSpawn, now = Date.now } = {}) {
  let cache = null; // { at, result: Promise }
  const read = async () => {
    const path = await findBinary('grok');
    if (!path) return null;
    return askGrok(path, async (connection) => {
      const { signedIn, plan } = await initialize(connection);
      return signedIn ? { plan, ...await connection.request('_x.ai/billing', {}) } : null;
    }, { spawn });
  };
  return ({ force = false } = {}) => {
    const age = cache ? now() - cache.at : Infinity;
    if (age < (force ? GROK_LIMITS_FORCED_TTL_MS : GROK_LIMITS_TTL_MS)) return cache.result;
    const entry = { at: now(), result: read() };
    cache = entry;
    entry.result.catch(() => { if (cache === entry) cache = null; });
    return entry.result;
  };
}

export class AcpManager {
  constructor({ engine, emit, requestPermission, persistSession, isRestricted = () => false, findBinary = which, spawn = nodeSpawn }) {
    this.engine = engine;
    this.label = engineLabel(engine);
    this.emit = emit;
    this.requestPermission = requestPermission; // (req) => Promise<{behavior}>
    this.persistSession = persistSession; // (projectId, sessionId) => void
    this.isRestricted = isRestricted; // (project) => boolean
    this.findBinary = findBinary;
    this.spawn = spawn;
    this.sessions = new Map(); // projectId -> session
    this.starting = new Map(); // projectId -> { session, promise }
    this.models = []; // catalog reported by the latest session
  }

  has(projectId) { return this.sessions.has(projectId); }

  async start(project, options = {}) {
    if (this.sessions.has(project.id)) return { resumed: true };
    const pending = this.starting.get(project.id);
    if (pending) return pending.promise;
    const session = { projectId: project.id, stopped: false, stderr: '', queued: 0, turns: Promise.resolve() };
    const promise = this._start(session, project, options);
    this.starting.set(project.id, { session, promise });
    try {
      return await promise;
    } catch (error) {
      this._close(session);
      this.emit(project.id, { type: 'deck:error', error: error.message });
      throw error;
    } finally {
      this.starting.delete(project.id);
    }
  }

  async _start(session, project, { resume = false, model = '', systemPrompt: projectPrompt = '' }) {
    const systemPrompt = [DECK_TASK_BOARD_PROMPT, projectPrompt].filter(Boolean).join('\n\n');
    // The secure data gateway works through Claude hooks and Codex tools. This engine has
    // neither, so it could send protected data to the model.
    if (this.isRestricted(project)) {
      throw new Error(`${this.label} cannot run in this project: its data is protected by the secure gateway. Use Claude or Codex.`);
    }
    const runtime = ACP_RUNTIMES[this.engine];
    const path = await this.findBinary(AGENT_RUNTIMES[this.engine].bin);
    if (!path) throw new Error(`${this.label} is not installed. Open Tools → Integrations.`);
    if (session.stopped) throw new Error(`${this.label} session was stopped`);

    session.child = this.spawn(path, runtime.args, {
      cwd: project.dir,
      env: subscriptionEnv(this.engine),
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    session.connection = new Connection(session.child, {
      onRequest: (method, params) => this._onRequest(session, method, params),
      onNotification: (method, params) => {
        // Sub-agents report under their own session ids; the chat shows the main session.
        if (method !== 'session/update' || params.sessionId !== session.id) return;
        this._emitAll(session, session.translator.update(params.update));
        const used = params._meta?.totalTokens; // Grok
        if (used && used !== session.contextUsed) {
          session.contextUsed = used;
          const size = this.models.find((item) => item.id === session.model)?.contextWindow || 0;
          this._emitAll(session, [{ type: 'deck:context', used, size }]);
        }
      },
    });
    session.translator = createAcpTranslator({ model: () => session.model });
    session.child.stderr.on('data', (data) => { session.stderr = (session.stderr + data).slice(-600); });
    session.child.on('error', (error) => this._onExit(session, error.message));
    session.child.on('exit', (code) => this._onExit(session, `${this.label} stopped (exit code ${code ?? 'none'})`));

    const { connection } = session;
    const resumeId = resume ? project[acpSessionKey(this.engine)] : '';
    let opened;
    try {
      await initialize(connection);
      const params = { cwd: project.dir, mcpServers: [] };
      opened = resumeId
        ? await connection.request('session/resume', { ...params, sessionId: resumeId })
        : await connection.request('session/new', {
          ...params,
          ...(systemPrompt && this.engine === 'grok' ? { _meta: { rules: systemPrompt } } : {}),
        });
    } catch (error) {
      if (error.code === AUTH_REQUIRED) {
        throw new Error(`${this.label} is not signed in. Open Tools → Integrations and click Authorize.`);
      }
      if (resumeId) throw new Error(`Could not restore the ${this.label} session. The saved conversation was kept. ${error.message}`);
      throw error;
    }

    session.id = resumeId || opened.sessionId;
    const catalog = acpModels(opened);
    if (catalog.models.length) this.models = catalog.models;
    session.configId = catalog.configId;
    session.model = catalog.current;
    session.defaultModel = catalog.current;
    if (model && model !== session.model) await this._applyModel(session, model);
    // ACP has no standard field for a system prompt: Grok takes it as session rules, for
    // other agents it travels with the first message.
    session.preamble = resumeId || this.engine === 'grok' ? '' : systemPrompt;
    if (session.stopped) throw new Error(`${this.label} session was stopped`);

    this.sessions.set(project.id, session);
    this.persistSession(project.id, session.id);
    this.emit(project.id, {
      type: 'system', subtype: 'init', session_id: session.id, cwd: project.dir, model: session.model,
      tools: [], slash_commands: [], skills: [],
    });
    return { resumed: !!resumeId };
  }

  _emitAll(session, events) {
    if (session.stopped) return;
    for (const event of events) this.emit(session.projectId, event);
  }

  _onExit(session, reason) {
    if (session.exited) return;
    session.exited = true;
    const detail = session.stderr.trim();
    session.connection.close(new Error(detail ? `${reason}: ${detail}` : reason));
    if (this.sessions.get(session.projectId) !== session) return;
    this.sessions.delete(session.projectId);
    // An active turn reports the failure itself.
    if (!session.queued) this._emitAll(session, [{ type: 'deck:closed' }]);
  }

  async _onRequest(session, method, params) {
    if (method !== 'session/request_permission') {
      throw Object.assign(new Error(`Method not found: ${method}`), { code: METHOD_NOT_FOUND });
    }
    const { card, events } = session.translator.permission(params.toolCall);
    this._emitAll(session, events);
    const signal = session.abort?.signal;
    if (session.stopped || signal?.aborted) return { outcome: { outcome: 'cancelled' } };
    const answer = await this.requestPermission({
      requestId: `${this.engine}:${randomUUID()}`,
      projectId: session.projectId,
      ...card,
      signal,
    });
    if (session.stopped || signal?.aborted) return { outcome: { outcome: 'cancelled' } };
    return acpPermissionOutcome(params.options, answer?.behavior === 'allow');
  }

  // Resolves when the message is accepted. Messages sent during a turn run after it.
  async send(projectId, content) {
    const session = this.sessions.get(projectId);
    if (!session) throw new Error(`${this.label} session is not running`);
    const prompt = acpPrompt(content);
    if (session.preamble) {
      prompt.unshift({ type: 'text', text: `<system-instructions>\n${session.preamble}\n</system-instructions>` });
      session.preamble = '';
    }
    session.queued += 1;
    session.turns = session.turns.then(() => this._runTurn(session, prompt));
  }

  async _runTurn(session, prompt) {
    if (session.exited) return;
    session.abort = new AbortController();
    let end;
    try {
      const { stopReason } = await session.connection.request('session/prompt', { sessionId: session.id, prompt });
      if (stopReason === 'refusal') end = { type: 'result', subtype: 'refused by the model' };
      else if (stopReason === 'max_tokens' || stopReason === 'max_turn_requests') end = { type: 'result', subtype: `stopped by the ${stopReason} limit` };
      else end = { type: 'result', subtype: stopReason === 'cancelled' ? 'interrupted' : 'success' };
    } catch (error) {
      end = { type: 'deck:error', error: `${this.label}: ${error.message}` };
    }
    session.queued -= 1;
    session.abort = null;
    this._emitAll(session, session.translator.flush());
    // More messages wait: the chat stays busy until the last one is done.
    if (!session.queued || end.type === 'deck:error') this._emitAll(session, [end]);
  }

  steer(projectId, content) { return this.send(projectId, content); }

  async interrupt(projectId) {
    const session = this.sessions.get(projectId);
    if (!session) return this.emit(projectId, { type: 'deck:closed' });
    if (!session.abort) return this.emit(projectId, { type: 'result', subtype: 'interrupted' });
    session.connection.notify('session/cancel', { sessionId: session.id });
    session.abort.abort();
  }

  _close(session) {
    session.stopped = true;
    session.abort?.abort();
    session.child?.kill();
  }

  stop(projectId) {
    const session = this.sessions.get(projectId) || this.starting.get(projectId)?.session;
    if (!session) return;
    this.sessions.delete(projectId);
    this._close(session);
  }

  stopAll() {
    for (const projectId of [...this.sessions.keys(), ...this.starting.keys()]) this.stop(projectId);
  }

  async _applyModel(session, model) {
    if (session.configId) {
      await session.connection.request('session/set_config_option', { sessionId: session.id, configId: session.configId, value: model });
    } else {
      await session.connection.request('session/set_model', { sessionId: session.id, modelId: model });
    }
    session.model = model;
  }

  async setModel(projectId, model) {
    const session = this.sessions.get(projectId);
    if (!session) return false;
    await this._applyModel(session, model || session.defaultModel);
    return true;
  }

  async listModels() { return this.models; }

  // Same surface as the other managers; ACP has no counterpart.
  async history() { return []; }
  async mcpStatus() { return []; }
  async mcpReconnect() {}
  async mcpToggle() {}
  async stopTask() {}
}

export function createAcpEngines(engines, options) {
  return Object.fromEntries(engines.map((engine) => [engine, new AcpManager({
    ...options,
    engine,
    persistSession: (projectId, sessionId) => options.saveProject(projectId, { [acpSessionKey(engine)]: sessionId }),
  })]));
}
