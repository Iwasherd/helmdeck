// Per-host Personal Access Token store. Tokens are encrypted with electron safeStorage
// (OS keyring) and live only in the main process — they never cross to the renderer.
import { app, safeStorage } from 'electron';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const file = () => join(app.getPath('userData'), 'forge-auth.json');

function load() { try { return JSON.parse(readFileSync(file(), 'utf8')); } catch { return {}; } }
function save(data) {
  try { mkdirSync(app.getPath('userData'), { recursive: true }); writeFileSync(file(), JSON.stringify(data, null, 2), { mode: 0o600 }); }
  catch { /* ignore */ }
}

export function setToken(host, token, login = '') {
  const data = load();
  const enc = safeStorage.isEncryptionAvailable()
    ? 'v1:' + safeStorage.encryptString(token).toString('base64')
    : 'pt:' + Buffer.from(token, 'utf8').toString('base64'); // no OS keyring → obfuscated only
  data[host] = { enc, login };
  save(data);
}

export function getToken(host) {
  const e = load()[host];
  if (!e) return null;
  try {
    if (e.enc.startsWith('v1:')) return safeStorage.decryptString(Buffer.from(e.enc.slice(3), 'base64'));
    if (e.enc.startsWith('pt:')) return Buffer.from(e.enc.slice(3), 'base64').toString('utf8');
  } catch { return null; }
  return null;
}

export function hasToken(host) { return !!load()[host]; }
export function getLogin(host) { return load()[host]?.login || ''; }
export function removeToken(host) { const d = load(); delete d[host]; save(d); }
export function listHosts() { return Object.keys(load()); }
