import pty from 'node-pty';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { accessSync, chmodSync, constants, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';

const exec = promisify(execFile);
const require = createRequire(import.meta.url);

function ensurePtyHelperExecutable() {
  if (process.platform !== 'darwin') return;
  // node-pty 1.1 prebuilds can arrive with spawn-helper mode 0644. Use its
  // native loader to find exactly the helper used by this runtime/architecture.
  const utilsPath = require.resolve('node-pty/lib/utils.js');
  const { dir } = require(utilsPath).loadNativeModule('pty');
  const helper = resolve(dirname(utilsPath), dir, 'spawn-helper')
    .replace('app.asar', 'app.asar.unpacked')
    .replace('node_modules.asar', 'node_modules.asar.unpacked');
  try {
    accessSync(helper, constants.X_OK);
  } catch {
    chmodSync(helper, (statSync(helper).mode & 0o777) | 0o100);
  }
}

/**
 * Project terminals. With tmux each session lives independently of Helmdeck:
 * closing the app only detaches, and the processes keep running.
 * Without tmux it is a plain shell (not persistent), with a hint to install tmux.
 */
export class TerminalManager {
  constructor({ emit }) {
    this.emit = emit; // (projectId, channel, payload)
    this.ptys = new Map(); // projectId -> pty
  }

  async tmuxAvailable() {
    try {
      await exec('tmux', ['-V']);
      return true;
    } catch {
      return false;
    }
  }

  sessionName(project) {
    return `deck_${project.id.slice(0, 8)}`;
  }

  async open(project, { cols = 80, rows = 24 } = {}) {
    if (this.ptys.has(project.id)) return { attached: true, tmux: null };

    ensurePtyHelperExecutable();

    const useTmux = await this.tmuxAvailable();
    let proc;
    if (useTmux) {
      const name = this.sessionName(project);
      // create the background session if it does not exist yet
      try {
        await exec('tmux', ['has-session', '-t', name]);
      } catch {
        await exec('tmux', ['new-session', '-d', '-s', name, '-c', project.dir]);
      }
      // an existing session may have stayed in another folder, so fix cwd if it differs
      try {
        const { stdout } = await exec('tmux', ['display-message', '-p', '-t', name, '#{pane_current_path}']);
        if (stdout.trim() !== project.dir) {
          const q = `'${project.dir.replace(/'/g, `'\\''`)}'`;
          await exec('tmux', ['send-keys', '-t', name, `cd ${q}`, 'Enter']);
        }
      } catch { /* not critical */ }
      proc = pty.spawn('tmux', ['attach-session', '-t', name], {
        name: 'xterm-256color',
        cols, rows,
        cwd: project.dir,
        env: { ...process.env, TERM: 'xterm-256color' },
      });
    } else {
      const shell = process.env.SHELL || 'bash';
      proc = pty.spawn(shell, [], {
        name: 'xterm-256color',
        cols, rows,
        cwd: project.dir,
        env: { ...process.env, TERM: 'xterm-256color' },
      });
    }

    proc.onData((data) => this.emit(project.id, 'term:data', data));
    proc.onExit(({ exitCode }) => {
      this.ptys.delete(project.id);
      this.emit(project.id, 'term:exit', exitCode);
    });

    this.ptys.set(project.id, proc);
    return { attached: false, tmux: useTmux };
  }

  input(projectId, data) {
    this.ptys.get(projectId)?.write(data);
  }

  resize(projectId, cols, rows) {
    try {
      this.ptys.get(projectId)?.resize(cols, rows);
    } catch { /* the terminal may already be closed */ }
  }

  // Detach (the tmux session and its processes keep running)
  detach(projectId) {
    const proc = this.ptys.get(projectId);
    if (proc) {
      this.ptys.delete(projectId);
      proc.kill();
    }
  }

  detachAll() {
    for (const [id] of this.ptys) this.detach(id);
  }
}
