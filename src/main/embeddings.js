// Bridge to embed-service.mjs (system node via a login shell, so node is found on PATH).
// If node or the model is unavailable, degrade to null (KB search falls back to keyword).
import { spawn } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { app } from 'electron';

let proc = null;
let disabled = false;
let buf = '';
let seq = 0;
const pending = new Map();

function start() {
  if (proc || disabled) return;
  const script = join(dirname(fileURLToPath(import.meta.url)), 'embed-service.mjs');
  const shell = process.env.SHELL || '/bin/bash';
  try {
    proc = spawn(shell, ['-lc', `node ${JSON.stringify(script)}`], {
      cwd: app.getAppPath(),
      stdio: ['pipe', 'pipe', 'inherit'],
    });
  } catch { disabled = true; return; }
  proc.on('error', () => { disabled = true; proc = null; });
  proc.on('exit', () => { proc = null; for (const r of pending.values()) r(null); pending.clear(); });
  proc.stdout.on('data', (d) => {
    buf += d.toString();
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i); buf = buf.slice(i + 1);
      let m; try { m = JSON.parse(line); } catch { continue; }
      if (m.ready) continue;
      const r = pending.get(m.id);
      if (r) { pending.delete(m.id); r(m.error ? null : m.vectors); }
    }
  });
}

export function embeddingsAvailable() { return !disabled; }

// texts: string[] → Promise<number[][]|null>
export function embed(texts) {
  if (disabled || !texts || !texts.length) return Promise.resolve(null);
  start();
  if (!proc) return Promise.resolve(null);
  return new Promise((resolve) => {
    const id = ++seq;
    pending.set(id, resolve);
    try { proc.stdin.write(`${JSON.stringify({ id, texts })}\n`); }
    catch { pending.delete(id); resolve(null); return; }
    setTimeout(() => { if (pending.has(id)) { pending.delete(id); resolve(null); } }, 120000);
  });
}

export function cosine(a, b) {
  if (!a || !b || a.length !== b.length) return 0;
  let dot = 0;
  for (let i = 0; i < a.length; i++) dot += a[i] * b[i];
  return dot; // vectors are already normalized -> dot = cosine
}
