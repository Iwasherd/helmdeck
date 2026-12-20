import { execFile, spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);

function firstLine(s) {
  return String(s || '').split(/\r?\n/).find(Boolean) || '';
}

async function runVersion(cmd, args) {
  try {
    const { stdout, stderr } = await exec(cmd, args, { maxBuffer: 1_000_000 });
    return firstLine(stdout || stderr);
  } catch (err) {
    return firstLine(err.stdout || err.stderr || err.message);
  }
}

async function which(cmd, extraPath = '') {
  const env = { ...process.env };
  if (extraPath) env.PATH = `${extraPath}:${env.PATH || ''}`;
  try {
    const { stdout } = await exec('which', [cmd], { env, maxBuffer: 100_000 });
    return stdout.trim().split('\n')[0] || '';
  } catch {
    return '';
  }
}

export class DebugToolchain {
  constructor({ userDataPath, emit } = {}) {
    this.userDataPath = userDataPath;
    this.emit = emit;
  }

  root() {
    const base = typeof this.userDataPath === 'function' ? this.userDataPath() : this.userDataPath;
    return join(base || process.cwd(), 'tools');
  }

  goBinDir() {
    return join(this.root(), 'go', 'bin');
  }

  env(extra = {}) {
    return {
      ...process.env,
      ...extra,
      PATH: `${this.goBinDir()}:${extra.PATH || process.env.PATH || ''}`,
    };
  }

  async toolPath(name) {
    if (name === 'dlv') {
      const managed = join(this.goBinDir(), 'dlv');
      if (existsSync(managed)) return managed;
      return which('dlv', this.goBinDir());
    }
    return which(name, this.goBinDir());
  }

  async status() {
    const go = await which('go');
    const dlv = await this.toolPath('dlv');
    const node = await which('node');
    const bun = await which('bun');
    return {
      toolsRoot: this.root(),
      managedGoBin: this.goBinDir(),
      go: {
        ok: !!go,
        path: go,
        version: go ? await runVersion(go, ['version']) : '',
        installable: false,
      },
      dlv: {
        ok: !!dlv,
        path: dlv,
        managed: !!dlv && dlv.startsWith(this.goBinDir()),
        version: dlv ? await runVersion(dlv, ['version']) : '',
        installable: !!go,
      },
      node: {
        ok: !!node,
        path: node,
        version: node ? await runVersion(node, ['--version']) : '',
        installable: false,
      },
      bun: {
        ok: !!bun,
        path: bun,
        version: bun ? await runVersion(bun, ['--version']) : '',
        installable: false,
      },
    };
  }

  async install(tool) {
    if (tool !== 'dlv') throw new Error(`Unsupported managed debugger tool: ${tool}`);
    const go = await which('go');
    if (!go) throw new Error('Go toolchain is not installed or not in PATH. Install Go first, then install dlv.');
    const binDir = this.goBinDir();
    mkdirSync(binDir, { recursive: true });
    const env = { ...process.env, GOBIN: binDir, PATH: process.env.PATH || '' };
    this.emit?.({ type: 'toolchain:install', tool, state: 'running', message: `Installing dlv into ${binDir}` });
    await new Promise((resolve, reject) => {
      const child = spawn(go, ['install', 'github.com/go-delve/delve/cmd/dlv@latest'], {
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let output = '';
      child.stdout.on('data', (b) => {
        output += String(b);
        this.emit?.({ type: 'toolchain:install', tool, stream: 'stdout', message: String(b) });
      });
      child.stderr.on('data', (b) => {
        output += String(b);
        this.emit?.({ type: 'toolchain:install', tool, stream: 'stderr', message: String(b) });
      });
      child.on('error', reject);
      child.on('exit', (code) => {
        if (code === 0) resolve();
        else reject(new Error(output.trim() || `go install exited with ${code}`));
      });
    });
    this.emit?.({ type: 'toolchain:install', tool, state: 'done', message: 'dlv installed' });
    return this.status();
  }
}
