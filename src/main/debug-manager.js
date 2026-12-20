import { spawn, execFile } from 'node:child_process';
import net from 'node:net';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { TraceMap, originalPositionFor } from '@jridgewell/trace-mapping';
import { breakpointProblemForLine } from '../shared/debug-breakpoints.js';

const exec = promisify(execFile);
const SKIP_DIRS = new Set([
  '.git', '.hg', '.svn', '.cache', '.kb-build', '.next', '.svelte-kit', '.turbo',
  'node_modules', 'dist', 'build', 'coverage', 'vendor',
]);
const SOURCE_EXT = new Set(['.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs', '.go']);
const RUN_SCRIPT_NAME = /(debug|start|dev|serve|server|worker|watch|local|api|consumer|queue|cron)/i;
const NON_RUNTIME_SCRIPT_NAME = /^(build|test|lint|format|prepare|postinstall|knip|check|typecheck|clean|seed|migrate)(:|$)/i;
const NON_RUNTIME_SCRIPT_CMD = /\b(vite build|vitest|eslint|prettier|tsc\b|playwright|jest|mocha|lint-staged|husky|knip)\b/i;
const RUNTIME_SCRIPT_CMD = /\b(node|nest|vite|next|nuxt|tsx|ts-node|bun|nodemon|serverless|cdk)\b/i;
const NODE_INSPECTOR_PORT = 9229;
const GO_DAP_PORT = 38697;

const DEBUG_ADAPTERS = {
  goDap: {
    protocol: 'dap',
    defaultPort: GO_DAP_PORT,
    scopeDir(project, target) {
      return target.moduleDir || target.serviceDir || dirname(target.file || '') || project.dir;
    },
  },
  nodeCdp: {
    protocol: 'cdp',
    defaultPort: NODE_INSPECTOR_PORT,
    scopeDir(project, target) {
      return target.serviceDir || (target.file ? dirname(target.file) : project.dir);
    },
  },
};

function asArray(v) {
  return Array.isArray(v) ? v : [];
}

function debugAdapterFor(target) {
  return target?.kind === 'go-main' ? DEBUG_ADAPTERS.goDap : DEBUG_ADAPTERS.nodeCdp;
}

function isWithinDir(root, file) {
  const rel = relative(resolve(root), resolve(file));
  return !!rel && !rel.startsWith('..') && !isAbsolute(rel);
}

function safeJson(path) {
  try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; }
}

function packageManager(dir, pkg = {}) {
  if (pkg.packageManager) return pkg.packageManager.split('@')[0];
  if (existsSync(join(dir, 'bun.lockb')) || existsSync(join(dir, 'bun.lock'))) return 'bun';
  if (existsSync(join(dir, 'pnpm-lock.yaml'))) return 'pnpm';
  if (existsSync(join(dir, 'yarn.lock'))) return 'yarn';
  return 'npm';
}

function scriptRuntime(pm, script) {
  if (pm === 'bun' || /^\s*bun(\s|$)/.test(script)) return 'bun';
  return 'node';
}

function scriptWorkspaceDir(pkgDir, pkg, script) {
  if (!pkg?.workspaces) return '';
  const m = String(script || '').match(/(?:--workspace|-w)\s*[= ]\s*([^\s]+)/);
  if (!m) return '';
  const name = m[1].replace(/^['"]|['"]$/g, '');
  if (!name || name.startsWith('-')) return '';
  const dir = resolve(pkgDir, name);
  return existsSync(join(dir, 'package.json')) ? dir : '';
}

function envFiles(dir) {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isFile() && e.name.startsWith('.env'))
      .map((e) => join(dir, e.name))
      .sort((a, b) => {
        const aw = basename(a) === '.env' ? 0 : basename(a).includes('local') ? 1 : 2;
        const bw = basename(b) === '.env' ? 0 : basename(b).includes('local') ? 1 : 2;
        return aw - bw || a.localeCompare(b);
      });
  } catch {
    return [];
  }
}

function parseDotEnv(text) {
  const out = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) continue;
    let value = m[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    out[m[1]] = value.replace(/\\n/g, '\n');
  }
  return out;
}

function toFilePath(urlOrPath) {
  if (!urlOrPath) return '';
  try {
    if (urlOrPath.startsWith('file://')) return fileURLToPath(urlOrPath);
  } catch { /* ignore */ }
  return urlOrPath;
}

function escapeRegex(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function validateBreakpointFileLine(file, line) {
  const lineNo = Math.max(1, Number(line || 1));
  let lines = [];
  try {
    const st = statSync(file);
    if (st.size > 2_000_000) return { line: lineNo };
    lines = readFileSync(file, 'utf8').split(/\r?\n/);
  } catch {
    return { line: lineNo };
  }
  const problem = breakpointProblemForLine({
    getLine: (n) => lines[n - 1] || '',
    lineNumber: lineNo,
    filePath: file,
  });
  if (problem) throw new Error(`Cannot set breakpoint on line ${lineNo}: ${problem}`);
  return { line: lineNo };
}

function walk(dir, visit, limit = 4000) {
  let count = 0;
  const run = (d) => {
    if (count >= limit) return;
    let entries;
    try { entries = readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (count >= limit) return;
      const full = join(d, e.name);
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name) && !e.name.startsWith('.')) run(full);
      } else if (e.isFile()) {
        count += 1;
        visit(full);
      }
    }
  };
  run(dir);
}

function walkNamedFiles(dir, names, visit, limitDirs = 6000) {
  let count = 0;
  const wanted = new Set(names);
  const run = (d) => {
    if (count >= limitDirs) return;
    count += 1;
    let entries;
    try { entries = readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.isFile() && wanted.has(e.name)) visit(join(d, e.name));
    }
    for (const e of entries) {
      if (count >= limitDirs) return;
      if (!e.isDirectory()) continue;
      if (SKIP_DIRS.has(e.name) || e.name.startsWith('.')) continue;
      run(join(d, e.name));
    }
  };
  run(dir);
}

function unique(arr) {
  return [...new Set(arr.filter(Boolean))];
}

function serviceEnvFiles(projectDir, ...serviceDirs) {
  const dirs = unique(serviceDirs.filter(Boolean));
  if (!dirs.length || dirs.some((d) => d === projectDir)) return envFiles(projectDir);
  return unique(dirs.flatMap((d) => envFiles(d)));
}

function findPackageJsons(projectDir) {
  const out = [];
  const rootPkg = join(projectDir, 'package.json');
  if (existsSync(rootPkg)) out.push(rootPkg);
  walkNamedFiles(projectDir, ['package.json'], (file) => out.push(file));
  return unique(out).sort((a, b) => a.length - b.length || a.localeCompare(b)).slice(0, 200);
}

function findGoModDirs(projectDir) {
  const out = [];
  const rootMod = join(projectDir, 'go.mod');
  if (existsSync(rootMod)) out.push(projectDir);
  walkNamedFiles(projectDir, ['go.mod'], (file) => out.push(dirname(file)));
  return unique(out).sort((a, b) => a.length - b.length || a.localeCompare(b)).slice(0, 200);
}

async function commandExists(cmd) {
  try {
    await exec('which', [cmd], { maxBuffer: 100_000 });
    return true;
  } catch {
    return false;
  }
}

function portAvailable(port) {
  return new Promise((resolvePort) => {
    const server = net.createServer();
    server.once('error', () => resolvePort(false));
    server.once('listening', () => {
      server.close(() => resolvePort(true));
    });
    server.listen(port, '127.0.0.1');
  });
}

async function pickAvailablePort(preferred) {
  if (await portAvailable(preferred)) return preferred;
  return new Promise((resolvePort, rejectPort) => {
    const server = net.createServer();
    server.once('error', rejectPort);
    server.once('listening', () => {
      const port = server.address().port;
      server.close(() => resolvePort(port));
    });
    server.listen(0, '127.0.0.1');
  });
}

class CdpClient {
  constructor(url, emit) {
    this.url = url;
    this.emit = emit;
    this.seq = 0;
    this.pending = new Map();
    this.handlers = new Map();
    this.ws = null;
  }

  async connect() {
    if (!globalThis.WebSocket) throw new Error('WebSocket is not available in this Electron runtime');
    this.ws = new WebSocket(this.url);
    await new Promise((resolveConnect, rejectConnect) => {
      const timer = setTimeout(() => rejectConnect(new Error('CDP websocket timeout')), 8000);
      this.ws.onopen = () => { clearTimeout(timer); resolveConnect(); };
      this.ws.onerror = () => { clearTimeout(timer); rejectConnect(new Error('CDP websocket failed')); };
    });
    this.ws.onmessage = (event) => this.onMessage(String(event.data || ''));
    this.ws.onclose = () => this.emit?.({ type: 'disconnect' });
  }

  on(method, fn) {
    const list = this.handlers.get(method) || [];
    list.push(fn);
    this.handlers.set(method, list);
  }

  onMessage(text) {
    let msg;
    try { msg = JSON.parse(text); } catch { return; }
    if (msg.id && this.pending.has(msg.id)) {
      const p = this.pending.get(msg.id);
      this.pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
      else p.resolve(msg.result || {});
      return;
    }
    if (msg.method) {
      for (const fn of this.handlers.get(msg.method) || []) fn(msg.params || {});
    }
  }

  send(method, params = {}) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) throw new Error('Debugger is not connected');
    const id = ++this.seq;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      setTimeout(() => {
        if (this.pending.delete(id)) reject(new Error(`${method} timeout`));
      }, 10000);
    });
  }

  close() {
    try { this.ws?.close(); } catch { /* ignore */ }
  }
}

class DapClient {
  constructor(port, emit) {
    this.port = port;
    this.emit = emit;
    this.seq = 0;
    this.pending = new Map();
    this.handlers = new Map();
    this.socket = null;
    this.buffer = Buffer.alloc(0);
  }

  async connect() {
    const deadline = Date.now() + 12000;
    let lastErr = null;
    while (Date.now() < deadline) {
      try {
        await new Promise((resolveConnect, rejectConnect) => {
          const socket = net.createConnection({ host: '127.0.0.1', port: this.port });
          const timer = setTimeout(() => {
            socket.destroy();
            rejectConnect(new Error('DAP connect timeout'));
          }, 1500);
          socket.once('connect', () => {
            clearTimeout(timer);
            this.socket = socket;
            resolveConnect();
          });
          socket.once('error', (err) => {
            clearTimeout(timer);
            rejectConnect(err);
          });
        });
        this.socket.on('data', (chunk) => this.onData(chunk));
        this.socket.on('close', () => this.emit?.({ type: 'disconnect' }));
        return;
      } catch (err) {
        lastErr = err;
        await new Promise((r) => setTimeout(r, 250));
      }
    }
    throw new Error(`Could not connect to Delve DAP on 127.0.0.1:${this.port}: ${lastErr?.message || 'timeout'}`);
  }

  on(event, fn) {
    const list = this.handlers.get(event) || [];
    list.push(fn);
    this.handlers.set(event, list);
  }

  waitForEvent(event, timeoutMs = 10000) {
    return new Promise((resolveWait, rejectWait) => {
      const timer = setTimeout(() => rejectWait(new Error(`DAP ${event} event timeout`)), timeoutMs);
      const fn = (body) => {
        clearTimeout(timer);
        const list = this.handlers.get(event) || [];
        this.handlers.set(event, list.filter((x) => x !== fn));
        resolveWait(body);
      };
      this.on(event, fn);
    });
  }

  onData(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    while (true) {
      const headerEnd = this.buffer.indexOf('\r\n\r\n');
      if (headerEnd < 0) return;
      const header = this.buffer.slice(0, headerEnd).toString('utf8');
      const m = header.match(/Content-Length:\s*(\d+)/i);
      if (!m) {
        this.buffer = Buffer.alloc(0);
        return;
      }
      const len = Number(m[1]);
      const total = headerEnd + 4 + len;
      if (this.buffer.length < total) return;
      const body = this.buffer.slice(headerEnd + 4, total).toString('utf8');
      this.buffer = this.buffer.slice(total);
      let msg;
      try { msg = JSON.parse(body); } catch { continue; }
      this.onMessage(msg);
    }
  }

  onMessage(msg) {
    if (msg.type === 'response' && this.pending.has(msg.request_seq)) {
      const p = this.pending.get(msg.request_seq);
      this.pending.delete(msg.request_seq);
      if (msg.success === false) p.reject(new Error(msg.message || JSON.stringify(msg.body || msg)));
      else p.resolve(msg.body || {});
      return;
    }
    if (msg.type === 'event') {
      for (const fn of this.handlers.get(msg.event) || []) fn(msg.body || {});
      return;
    }
    if (msg.type === 'request') {
      this.respond(msg, false, { error: { format: `Helmdeck does not handle adapter request ${msg.command}` } });
    }
  }

  respond(request, success, body = {}) {
    const msg = {
      seq: ++this.seq,
      type: 'response',
      request_seq: request.seq,
      command: request.command,
      success,
      body,
    };
    this.write(msg);
  }

  send(command, args = {}, timeoutMs = 15000) {
    if (!this.socket || this.socket.destroyed) throw new Error('DAP client is not connected');
    const seq = ++this.seq;
    this.write({ seq, type: 'request', command, arguments: args });
    return new Promise((resolveReq, rejectReq) => {
      this.pending.set(seq, { resolve: resolveReq, reject: rejectReq });
      setTimeout(() => {
        if (this.pending.delete(seq)) rejectReq(new Error(`DAP ${command} timeout`));
      }, timeoutMs);
    });
  }

  write(msg) {
    const body = JSON.stringify(msg);
    this.socket.write(`Content-Length: ${Buffer.byteLength(body, 'utf8')}\r\n\r\n${body}`);
  }

  close() {
    try { this.socket?.destroy(); } catch { /* ignore */ }
  }
}

class SourceMapResolver {
  constructor(projectDir) {
    this.projectDir = projectDir;
    this.scripts = new Map();
    this.maps = new Map();
  }

  remember(script) {
    if (script?.scriptId) this.scripts.set(script.scriptId, script);
  }

  loadMapFor(script) {
    if (!script?.sourceMapURL) return null;
    const key = `${script.url || script.scriptId}::${script.sourceMapURL}`;
    if (this.maps.has(key)) return this.maps.get(key);
    let raw = '';
    let mapDir = dirname(toFilePath(script.url || this.projectDir));
    try {
      if (script.sourceMapURL.startsWith('data:')) {
        const idx = script.sourceMapURL.indexOf(',');
        const meta = script.sourceMapURL.slice(0, idx);
        const data = script.sourceMapURL.slice(idx + 1);
        raw = meta.includes('base64') ? Buffer.from(data, 'base64').toString('utf8') : decodeURIComponent(data);
      } else {
        const base = toFilePath(script.url || this.projectDir);
        const mapPath = script.sourceMapURL.startsWith('file://')
          ? fileURLToPath(script.sourceMapURL)
          : resolve(dirname(base), script.sourceMapURL);
        mapDir = dirname(mapPath);
        raw = readFileSync(mapPath, 'utf8');
      }
      const parsed = JSON.parse(raw);
      const holder = { map: new TraceMap(parsed), mapDir, sourceRoot: parsed.sourceRoot || '' };
      this.maps.set(key, holder);
      return holder;
    } catch {
      this.maps.set(key, null);
      return null;
    }
  }

  original(frame) {
    const loc = frame?.location;
    const script = loc ? this.scripts.get(loc.scriptId) : null;
    const fallback = {
      file: toFilePath(frame?.url || script?.url || ''),
      line: (loc?.lineNumber ?? 0) + 1,
      column: loc?.columnNumber ?? 0,
    };
    const holder = this.loadMapFor(script);
    if (!holder?.map) return fallback;
    try {
      const pos = originalPositionFor(holder.map, {
        line: (loc.lineNumber || 0) + 1,
        column: loc.columnNumber || 0,
      });
      if (!pos?.source) return fallback;
      const sourceRoot = holder.sourceRoot ? resolve(holder.mapDir, holder.sourceRoot) : holder.mapDir;
      return {
        file: pos.source.startsWith('file://') ? fileURLToPath(pos.source) : resolve(sourceRoot, pos.source),
        line: pos.line || fallback.line,
        column: pos.column ?? fallback.column,
        name: pos.name || '',
      };
    } catch {
      return fallback;
    }
  }
}

class DebugSession {
  constructor(manager, project, target, opts = {}) {
    this.manager = manager;
    this.project = project;
    this.target = target;
    this.opts = opts;
    this.id = `${project.id}:${Date.now()}`;
    this.adapter = debugAdapterFor(target);
    this.port = opts.port || this.adapter.defaultPort;
    this.child = null;
    this.cdp = null;
    this.dap = null;
    this.dapThreadId = 1;
    this.goConfigured = false;
    this.goBreakpointsByFile = new Map();
    this.sourceMaps = new SourceMapResolver(project.dir);
    this.breakpoints = new Map();
    this.hits = [];
    this.state = 'starting';
    this.skipInitialPause = false;
  }

  emit(event) {
    this.manager.emit(this.project.id, { sessionId: this.id, targetId: this.target.id, ...event });
  }

  cwd() {
    return this.target.serviceDir || (this.target.file ? dirname(this.target.file) : this.project.dir);
  }

  async env() {
    return this.manager.resolveEnv(this.project.dir, this.opts.env || {}, this.target.envFiles || []);
  }

  async start() {
    if (this.adapter.protocol === 'dap') return this.startGo();
    return this.startCdpRuntime();
  }

  async applyBreakpoints(breakpoints = []) {
    for (const bp of breakpoints) {
      try {
        await this.setBreakpoint(bp.file, bp.line);
      } catch (err) {
        this.emit({ type: 'log', level: 'error', message: `Breakpoint failed ${bp.file}:${bp.line}: ${err?.message || err}` });
      }
    }
    return this.snapshot();
  }

  async startGo() {
    const env = await this.env();
    const dlv = await this.manager.toolPath('dlv');
    if (!dlv) throw new Error('Delve is not installed. Install `dlv` from the Debugger toolchain panel to debug Go.');
    if (!this.opts.port) this.port = await pickAvailablePort(this.port);
    const args = ['dap', `--listen=127.0.0.1:${this.port}`];
    const program = dirname(this.target.file);
    this.spawnProcess(dlv, args, { cwd: program, env: this.manager.toolEnv(env) });
    this.emit({ type: 'log', level: 'info', message: `spawn ${dlv} ${args.join(' ')}` });
    this.dap = new DapClient(this.port, (event) => this.emit(event));
    await this.dap.connect();
    this.dap.on('output', (p) => {
      const text = p.output || '';
      if (text.trim()) this.emit({ type: 'log', stream: p.category || 'dap', message: text });
    });
    this.dap.on('stopped', (p) => this.onDapStopped(p));
    this.dap.on('continued', () => {
      this.state = 'running';
      this.emit({ type: 'state', state: this.state });
    });
    this.dap.on('terminated', () => {
      this.state = 'stopped';
      this.emit({ type: 'state', state: this.state });
    });
    await this.dap.send('initialize', {
      clientID: 'deck',
      clientName: 'Helmdeck',
      adapterID: 'go',
      pathFormat: 'path',
      linesStartAt1: true,
      columnsStartAt1: true,
      supportsVariableType: true,
      supportsVariablePaging: false,
      supportsRunInTerminalRequest: false,
      locale: 'en',
    });
    const initialized = this.dap.waitForEvent('initialized', 15000);
    await this.dap.send('launch', {
      mode: 'debug',
      program,
      cwd: program,
      env,
      args: asArray(this.opts.args),
      stopOnEntry: !!this.opts.stopOnEntry,
    }, 30000);
    await initialized;
    this.state = 'waiting';
    this.emit({ type: 'state', state: this.state, mode: 'dap', note: 'Delve DAP is ready. Set breakpoints, then Continue.' });
    return this.snapshot();
  }

  async startCdpRuntime() {
    const { command, args, env } = await this.launchCommand();
    this.spawnProcess(command, args, { cwd: this.cwd(), env });
    this.emit({ type: 'log', level: 'info', message: `spawn ${command} ${args.join(' ')}` });
    await this.attachCdp();
    return this.snapshot();
  }

  async launchCommand() {
    const env = await this.env();
    if (this.target.runtime === 'bun') {
      const cmd = 'bun';
      const args = this.target.kind === 'package-script'
        ? [`--inspect-wait=127.0.0.1:${this.port}`, 'run', this.target.name]
        : [`--inspect-wait=127.0.0.1:${this.port}`, this.target.file];
      return { command: cmd, args, env: this.manager.toolEnv(env) };
    }
    const inspect = `--inspect-brk=127.0.0.1:${this.port} --enable-source-maps`;
    const nodeOptions = [process.env.NODE_OPTIONS || '', env.NODE_OPTIONS || '', inspect].filter(Boolean).join(' ');
    if (this.target.kind === 'package-script') {
      const shell = process.env.SHELL || '/bin/bash';
      const envAll = {
        ...process.env,
        ...env,
        PATH: `${join(this.cwd(), 'node_modules', '.bin')}:${join(this.project.dir, 'node_modules', '.bin')}:${process.env.PATH || ''}`,
        npm_lifecycle_event: this.target.name,
      };
      let script = this.target.detail || '';
      if (/^\s*node(\s|$)/.test(script)) {
        script = script.replace(/^\s*node\b/, `node ${inspect}`);
        envAll.NODE_OPTIONS = [process.env.NODE_OPTIONS || '', env.NODE_OPTIONS || ''].filter(Boolean).join(' ');
      } else {
        envAll.NODE_OPTIONS = nodeOptions;
      }
      return { command: shell, args: ['-lc', script], env: this.manager.toolEnv(envAll) };
    }
    return { command: 'node', args: [this.target.file], env: this.manager.toolEnv({ ...env, NODE_OPTIONS: nodeOptions }) };
  }

  spawnProcess(command, args, options) {
    this.child = spawn(command, args, { ...options, stdio: ['pipe', 'pipe', 'pipe'] });
    this.child.stdout.on('data', (b) => this.emit({ type: 'log', stream: 'stdout', message: String(b) }));
    this.child.stderr.on('data', (b) => this.emit({ type: 'log', stream: 'stderr', message: String(b) }));
    this.child.on('exit', (code, signal) => {
      this.state = 'stopped';
      this.emit({ type: 'state', state: this.state, code, signal });
    });
  }

  async attachCdp() {
    const deadline = Date.now() + 12000;
    let wsUrl = '';
    while (Date.now() < deadline && !wsUrl) {
      try {
        const res = await fetch(`http://127.0.0.1:${this.port}/json/list`);
        const json = await res.json();
        wsUrl = asArray(json).find((x) => x.webSocketDebuggerUrl)?.webSocketDebuggerUrl || '';
      } catch { /* wait */ }
      if (!wsUrl) await new Promise((r) => setTimeout(r, 250));
    }
    if (!wsUrl) throw new Error(`Inspector did not open on 127.0.0.1:${this.port}`);
    this.cdp = new CdpClient(wsUrl, (event) => this.emit(event));
    await this.cdp.connect();
    this.cdp.on('Debugger.scriptParsed', (p) => this.sourceMaps.remember(p));
    this.cdp.on('Debugger.paused', (p) => this.onPaused(p));
    this.cdp.on('Debugger.resumed', () => {
      this.state = 'running';
      this.emit({ type: 'state', state: this.state });
    });
    await this.cdp.send('Runtime.enable');
    await this.cdp.send('Debugger.enable');
    this.state = 'waiting';
    this.emit({ type: 'state', state: this.state, mode: 'cdp' });
  }

  async onPaused(params) {
    if (this.skipInitialPause && (params.reason === 'Break on start' || params.reason === 'other')) {
      this.skipInitialPause = false;
      await this.cdp?.send('Debugger.resume').catch(() => {});
      this.state = 'running';
      this.emit({ type: 'state', state: this.state });
      return;
    }
    this.skipInitialPause = false;
    this.state = 'paused';
    const frames = [];
    for (const frame of asArray(params.callFrames).slice(0, 20)) {
      const mapped = this.sourceMaps.original(frame);
      const scopes = [];
      for (const scope of asArray(frame.scopeChain).slice(0, 4)) {
        const vars = await this.scopeVars(scope.object?.objectId).catch(() => []);
        scopes.push({ type: scope.type, vars });
      }
      frames.push({
        id: frame.callFrameId,
        functionName: frame.functionName || '(anonymous)',
        url: toFilePath(frame.url || ''),
        line: (frame.location?.lineNumber || 0) + 1,
        column: frame.location?.columnNumber || 0,
        original: mapped,
        scopes,
      });
    }
    const hit = { ts: Date.now(), reason: params.reason || 'pause', frames };
    this.hits.unshift(hit);
    this.hits = this.hits.slice(0, 100);
    this.emit({ type: 'paused', state: this.state, hit });
  }

  async onDapStopped(params) {
    this.state = 'paused';
    this.dapThreadId = params.threadId || this.dapThreadId || 1;
    const frames = [];
    try {
      const stack = await this.dap.send('stackTrace', { threadId: this.dapThreadId, startFrame: 0, levels: 20 });
      for (const frame of asArray(stack.stackFrames).slice(0, 20)) {
        const scopes = [];
        const scopeRes = await this.dap.send('scopes', { frameId: frame.id }).catch(() => ({ scopes: [] }));
        for (const scope of asArray(scopeRes.scopes).slice(0, 4)) {
          const vars = await this.dapVars(scope.variablesReference).catch(() => []);
          scopes.push({ type: scope.name || 'scope', vars });
        }
        frames.push({
          id: frame.id,
          functionName: frame.name || '(unknown)',
          url: frame.source?.path || '',
          line: frame.line || 0,
          column: frame.column || 0,
          original: { file: frame.source?.path || '', line: frame.line || 0, column: frame.column || 0 },
          scopes,
        });
      }
    } catch (err) {
      this.emit({ type: 'log', level: 'error', message: `DAP stack read failed: ${err?.message || err}` });
    }
    const hit = { ts: Date.now(), reason: params.reason || 'pause', frames };
    this.hits.unshift(hit);
    this.hits = this.hits.slice(0, 100);
    this.emit({ type: 'paused', state: this.state, hit });
  }

  async dapVars(variablesReference) {
    if (!variablesReference || !this.dap) return [];
    const res = await this.dap.send('variables', { variablesReference, start: 0, count: 80 });
    return asArray(res.variables).slice(0, 80).map((v) => ({
      name: v.name,
      value: v.value ?? '',
      type: v.type || '',
      variablesReference: v.variablesReference || 0,
    }));
  }

  async scopeVars(objectId) {
    if (!objectId || !this.cdp) return [];
    const res = await this.cdp.send('Runtime.getProperties', { objectId, ownProperties: true, accessorPropertiesOnly: false });
    return asArray(res.result).slice(0, 40).map((p) => ({
      name: p.name,
      value: p.value?.description ?? p.value?.value ?? p.get?.description ?? '',
      type: p.value?.type || p.get?.type || '',
    }));
  }

  async command(name, params = {}) {
    if (this.dap) return this.dapCommand(name, params);
    if (!this.cdp) throw new Error('Debugger session is not attached to CDP');
    if (name === 'continue' && this.state === 'waiting') {
      this.skipInitialPause = true;
      await this.cdp.send('Runtime.runIfWaitingForDebugger', params);
      this.state = 'running';
      this.emit({ type: 'state', state: this.state });
      return {};
    }
    const map = {
      continue: 'Debugger.resume',
      pause: 'Debugger.pause',
      stepOver: 'Debugger.stepOver',
      stepInto: 'Debugger.stepInto',
      stepOut: 'Debugger.stepOut',
    };
    if (!map[name]) throw new Error(`Unknown debugger command: ${name}`);
    return this.cdp.send(map[name], params);
  }

  async dapCommand(name, params = {}) {
    const map = {
      continue: 'continue',
      pause: 'pause',
      stepOver: 'next',
      stepInto: 'stepIn',
      stepOut: 'stepOut',
    };
    if (!map[name]) throw new Error(`Unknown debugger command: ${name}`);
    if (name === 'continue' && !this.goConfigured) {
      await this.dap.send('configurationDone', {}, 30000);
      this.goConfigured = true;
      this.state = 'running';
      this.emit({ type: 'state', state: this.state });
      return {};
    }
    const args = name === 'pause'
      ? { threadId: params.threadId || this.dapThreadId || 1 }
      : { threadId: params.threadId || this.dapThreadId || 1, singleThread: false };
    const res = await this.dap.send(map[name], args);
    if (name !== 'pause') {
      this.state = 'running';
      this.emit({ type: 'state', state: this.state });
    }
    return res;
  }

  async setBreakpoint(file, line) {
    if (this.dap) return this.setDapBreakpoint(file, line);
    if (!this.cdp) throw new Error('Debugger session is not attached to CDP');
    const abs = resolve(this.project.dir, file);
    const rel = relative(this.project.dir, abs).replace(/\\/g, '/');
    const lineNumber = Math.max(0, Number(line || 1) - 1);
    const res = await this.cdp.send('Debugger.setBreakpointByUrl', {
      lineNumber,
      urlRegex: `(${escapeRegex(pathToFileURL(abs).href)}|${escapeRegex(abs)}|.*${escapeRegex(rel)}$|.*${escapeRegex(basename(abs))}$)`,
    });
    const id = res.breakpointId;
    this.breakpoints.set(id, { id, file: abs, line: lineNumber + 1, locations: res.locations || [] });
    this.emit({ type: 'breakpoint', action: 'set', breakpoint: this.breakpoints.get(id) });
    return this.breakpoints.get(id);
  }

  async setDapBreakpoint(file, line) {
    if (!this.dap) throw new Error('Debugger session is not attached to DAP');
    const abs = resolve(this.project.dir, file);
    const lineNo = Math.max(1, Number(line || 1));
    const list = this.goBreakpointsByFile.get(abs) || [];
    if (!list.some((bp) => bp.line === lineNo)) list.push({ line: lineNo });
    const res = await this.dap.send('setBreakpoints', {
      source: { name: basename(abs), path: abs },
      breakpoints: list,
      lines: list.map((bp) => bp.line),
      sourceModified: false,
    });
    const returned = asArray(res.breakpoints);
    const normalized = list.map((bp, i) => ({
      id: returned[i]?.id ? `dap:${returned[i].id}` : `dap:${abs}:${bp.line}`,
      dapId: returned[i]?.id || null,
      verified: returned[i]?.verified !== false,
      message: returned[i]?.message || '',
      file: abs,
      line: returned[i]?.line || bp.line,
    }));
    this.goBreakpointsByFile.set(abs, normalized.map((bp) => ({ line: bp.line, id: bp.id })));
    for (const bp of normalized) this.breakpoints.set(bp.id, bp);
    const breakpoint = normalized.find((bp) => bp.line === lineNo) || normalized[0];
    this.emit({ type: 'breakpoint', action: 'set', breakpoint });
    return breakpoint;
  }

  async removeBreakpoint(id) {
    if (this.dap) return this.removeDapBreakpoint(id);
    if (!this.cdp) throw new Error('Debugger session is not attached to CDP');
    await this.cdp.send('Debugger.removeBreakpoint', { breakpointId: id });
    const breakpoint = this.breakpoints.get(id);
    this.breakpoints.delete(id);
    this.emit({ type: 'breakpoint', action: 'removed', breakpoint });
    return { ok: true };
  }

  async removeDapBreakpoint(id) {
    if (!this.dap) throw new Error('Debugger session is not attached to DAP');
    const breakpoint = this.breakpoints.get(id);
    if (!breakpoint) return { ok: true };
    this.breakpoints.delete(id);
    const abs = breakpoint.file;
    const remaining = [...this.breakpoints.values()].filter((bp) => bp.file === abs).map((bp) => ({ line: bp.line }));
    this.goBreakpointsByFile.set(abs, remaining);
    await this.dap.send('setBreakpoints', {
      source: { name: basename(abs), path: abs },
      breakpoints: remaining,
      lines: remaining.map((bp) => bp.line),
      sourceModified: false,
    });
    this.emit({ type: 'breakpoint', action: 'removed', breakpoint });
    return { ok: true };
  }

  async stop() {
    this.cdp?.close();
    this.cdp = null;
    try {
      if (this.dap) await this.dap.send('disconnect', { terminateDebuggee: true, restart: false }, 3000).catch(() => {});
    } catch { /* ignore */ }
    this.dap?.close();
    this.dap = null;
    if (this.child && !this.child.killed) this.child.kill('SIGTERM');
    this.state = 'stopped';
    this.emit({ type: 'state', state: this.state });
    return { ok: true };
  }

  snapshot() {
    return {
      id: this.id,
      target: this.target,
      port: this.port,
      state: this.state,
      breakpoints: [...this.breakpoints.values()],
      hits: this.hits,
    };
  }
}

export class DebugManager {
  constructor({ emit, toolchain } = {}) {
    this.emit = emit;
    this.toolchain = toolchain;
    this.sessions = new Map();
    this.projectBreakpoints = new Map();
  }

  toolEnv(extra = {}) {
    return this.toolchain?.env(extra) || { ...process.env, ...extra };
  }

  async toolPath(name) {
    if (this.toolchain?.toolPath) return this.toolchain.toolPath(name);
    return await commandExists(name) ? name : '';
  }

  discoverTargets(project) {
    const dir = project?.dir;
    if (!dir) return { targets: [], envFiles: [] };
    const targets = [];
    for (const pkgPath of findPackageJsons(dir)) {
      const pkgDir = dirname(pkgPath);
      const relDir = relative(dir, pkgDir).replace(/\\/g, '/');
      const service = relDir || '.';
      const pkg = safeJson(pkgPath);
      if (pkg?.scripts) {
        const pm = packageManager(pkgDir, pkg);
        for (const [name, script] of Object.entries(pkg.scripts)) {
          if (!script) continue;
          if (!RUN_SCRIPT_NAME.test(name)) continue;
          if (NON_RUNTIME_SCRIPT_NAME.test(name) && !/debug/i.test(name)) continue;
          if (NON_RUNTIME_SCRIPT_CMD.test(script) && !RUNTIME_SCRIPT_CMD.test(script)) continue;
          const runtime = scriptRuntime(pm, script);
          const sourceDir = scriptWorkspaceDir(pkgDir, pkg, script) || pkgDir;
          const sourceRelDir = relative(dir, sourceDir).replace(/\\/g, '/');
          const labelService = sourceRelDir || service;
          const id = relDir ? `pkg:${relDir}:${name}` : `pkg:${name}`;
          targets.push({
            id,
            kind: 'package-script',
            runtime,
            packageManager: pm,
            name,
            service,
            serviceDir: pkgDir,
            sourceDir,
            label: `${labelService === '.' ? '' : labelService + ' · '}${pm} run ${name}`,
            detail: script,
            envFiles: serviceEnvFiles(dir, pkgDir),
          });
        }
      }
    }
    for (const modDir of findGoModDirs(dir)) {
      walk(modDir, (file) => {
        if (extname(file) !== '.go') return;
        let text = '';
        try {
          const st = statSync(file);
          if (st.size > 500_000) return;
          text = readFileSync(file, 'utf8');
        } catch { return; }
        if (/^\s*package\s+main\b/m.test(text) && /\bfunc\s+main\s*\(/.test(text)) {
          const rel = relative(dir, file).replace(/\\/g, '/');
          const service = relative(dir, modDir).replace(/\\/g, '/') || '.';
          const entry = relative(dir, dirname(file)).replace(/\\/g, '/') || '.';
          targets.push({
            id: `go:${rel}`,
            kind: 'go-main',
            runtime: 'go',
            file,
            service,
            serviceDir: dirname(file),
            moduleDir: modDir,
            label: `${service === '.' ? '' : service + ' · '}go debug ${entry}`,
            detail: rel,
            envFiles: serviceEnvFiles(dir, modDir, dirname(file)),
          });
        }
      }, 1200);
    }
    return {
      targets: targets.slice(0, 500).map((t) => ({
        ...t,
        envFiles: (t.envFiles || []).map((p) => relative(dir, p).replace(/\\/g, '/')),
      })),
      envFiles: envFiles(dir).map((p) => relative(dir, p).replace(/\\/g, '/')),
    };
  }

  sourceFiles(project, { targetId = '', query = '', limit = 800 } = {}) {
    const dir = project?.dir;
    if (!dir) return [];
    const target = targetId ? this.discoverTargets(project).targets.find((t) => t.id === targetId) : null;
    const roots = unique([
      target?.sourceDir,
      target?.serviceDir,
      dir,
    ]).filter(Boolean);
    const seen = new Set();
    const q = String(query || '').toLowerCase();
    const out = [];
    for (const root of roots) {
      walk(root, (file) => {
        if (out.length >= limit) return;
        if (!SOURCE_EXT.has(extname(file))) return;
        const rel = relative(dir, file).replace(/\\/g, '/');
        if (seen.has(rel)) return;
        if (q && !rel.toLowerCase().includes(q) && !basename(file).toLowerCase().includes(q)) return;
        seen.add(rel);
        out.push({
          path: rel,
          label: rel,
          service: target?.service || '',
          runtime: extname(file) === '.go' ? 'go' : 'node',
        });
      }, 5000);
      if (out.length >= limit) break;
    }
    return out.sort((a, b) => {
      const ad = a.path.split('/').length;
      const bd = b.path.split('/').length;
      return ad - bd || a.path.localeCompare(b.path);
    }).slice(0, limit);
  }

  async resolveEnv(projectDir, opts = {}, targetEnvFiles = []) {
    const out = {};
    for (const rel of asArray(opts.files)) {
      const file = resolve(projectDir, rel);
      if (existsSync(file)) Object.assign(out, parseDotEnv(readFileSync(file, 'utf8')));
    }
    if (opts.autoEnvFiles !== false) {
      const autoFiles = targetEnvFiles.length ? targetEnvFiles : envFiles(projectDir);
      for (const file of unique(autoFiles)) {
        const abs = resolve(projectDir, file);
        const path = existsSync(file) ? file : abs;
        if (existsSync(path)) Object.assign(out, parseDotEnv(readFileSync(path, 'utf8')));
      }
    }
    if (opts.shellCommand) {
      const shell = process.env.SHELL || '/bin/bash';
      const cmd = `${opts.shellCommand}\nenv -0`;
      const { stdout } = await exec(shell, ['-lc', cmd], { cwd: projectDir, maxBuffer: 8_000_000 });
      for (const pair of stdout.split('\0')) {
        const idx = pair.indexOf('=');
        if (idx > 0) out[pair.slice(0, idx)] = pair.slice(idx + 1);
      }
    }
    for (const [k, v] of Object.entries(opts.inline || {})) if (k) out[k] = String(v);
    return out;
  }

  async launch(project, target, opts = {}) {
    if (!project?.id || !project?.dir) throw new Error('No active project');
    if (!target?.id) throw new Error('No debug target selected');
    await this.stop(project.id).catch(() => {});
    const session = new DebugSession(this, project, target, opts);
    this.sessions.set(project.id, session);
    try {
      await session.start();
      return await session.applyBreakpoints(this.breakpointsForTarget(project, target));
    } catch (err) {
      await session.stop().catch(() => {});
      this.sessions.delete(project.id);
      throw err;
    }
  }

  breakpointId(file, line) {
    return `pending:${file}:${Number(line || 1)}`;
  }

  normalizeBreakpoint(project, file, line) {
    const abs = resolve(project.dir, file);
    const { line: lineNo } = validateBreakpointFileLine(abs, line);
    return {
      id: this.breakpointId(abs, lineNo),
      file: abs,
      line: lineNo,
      pending: true,
      verified: null,
    };
  }

  breakpointsFor(projectId) {
    return [...(this.projectBreakpoints.get(projectId)?.values() || [])];
  }

  breakpointsForTarget(project, target) {
    const scopeDir = debugAdapterFor(target).scopeDir(project, target);
    return this.breakpointsFor(project.id).filter((bp) => isWithinDir(scopeDir, bp.file));
  }

  upsertProjectBreakpoint(project, file, line) {
    const bp = this.normalizeBreakpoint(project, file, line);
    const map = this.projectBreakpoints.get(project.id) || new Map();
    map.set(bp.id, bp);
    this.projectBreakpoints.set(project.id, map);
    return bp;
  }

  removeProjectBreakpoint(projectId, breakpoint) {
    const map = this.projectBreakpoints.get(projectId);
    if (!map || !breakpoint) return null;
    const id = breakpoint.id?.startsWith('pending:')
      ? breakpoint.id
      : this.breakpointId(resolve('/', breakpoint.file), breakpoint.line);
    if (map.has(id)) {
      const bp = map.get(id);
      map.delete(id);
      return bp;
    }
    for (const [key, bp] of map) {
      if (resolve('/', bp.file) === resolve('/', breakpoint.file) && Number(bp.line) === Number(breakpoint.line)) {
        map.delete(key);
        return bp;
      }
    }
    return null;
  }

  async setBreakpoint(project, file, line) {
    const pending = this.upsertProjectBreakpoint(project, file, line);
    const session = this.get(project.id);
    if (!session) {
      this.emit?.(project.id, { type: 'breakpoint', action: 'set', breakpoint: pending });
      return pending;
    }
    return session.setBreakpoint(pending.file, pending.line);
  }

  async removeBreakpoint(project, breakpointId) {
    const session = this.get(project.id);
    const active = session?.breakpoints?.get?.(breakpointId);
    const pendingMap = this.projectBreakpoints.get(project.id);
    const pending = pendingMap?.get(breakpointId);
    const matchedPending = this.removeProjectBreakpoint(project.id, active || pending);
    if (session && active) return session.removeBreakpoint(breakpointId);
    if (session && pending) {
      const activeMatch = [...session.breakpoints.values()].find((bp) => bp.file === pending.file && Number(bp.line) === Number(pending.line));
      if (activeMatch) return session.removeBreakpoint(activeMatch.id);
    }
    const removed = matchedPending || pending || { id: breakpointId };
    this.emit?.(project.id, { type: 'breakpoint', action: 'removed', breakpoint: removed });
    return { ok: true };
  }

  get(projectId) {
    return this.sessions.get(projectId);
  }

  async stop(projectId) {
    const session = this.sessions.get(projectId);
    if (!session) return { ok: true };
    const out = await session.stop();
    this.sessions.delete(projectId);
    return out;
  }

  stopAll() {
    return Promise.all([...this.sessions.keys()].map((projectId) => this.stop(projectId)));
  }

  snapshot(projectId) {
    const active = this.sessions.get(projectId)?.snapshot();
    if (active) return active;
    return {
      id: `idle:${projectId}`,
      target: null,
      port: null,
      state: 'idle',
      breakpoints: this.breakpointsFor(projectId),
      hits: [],
    };
  }
}
