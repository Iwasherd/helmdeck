import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createConnectionWatchdog } from './connection-watchdog.js';

const html = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'index.html'), 'utf8');
const script = html.match(/<script type="module">([\s\S]*?)<\/script>/)[1];
let listeners = [];
let visible;

class PhoneSocket {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  static all = [];
  constructor() { this.readyState = 0; this.sent = []; this.seq = 0; PhoneSocket.all.push(this); }
  open() { this.readyState = 1; this.onopen?.(); }
  send(raw) {
    const msg = JSON.parse(raw);
    this.sent.push(msg);
    if (msg.type === 'phone:rpc' && msg.cipher.method === 'projects.list') {
      queueMicrotask(() => this.receive({ type: 'desktop:rpc-result', cipher: { id: msg.cipher.id, result: [], seq: ++this.seq } }));
    }
  }
  receive(msg) { return this.onmessage?.({ data: JSON.stringify(msg) }); }
  close() { this.readyState = 2; queueMicrotask(() => { this.readyState = 3; this.onclose?.(); }); }
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(0);
  visible = true;
  PhoneSocket.all = [];
  vi.stubGlobal('WebSocket', PhoneSocket);
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visible ? 'visible' : 'hidden');
  document.body.innerHTML = new DOMParser().parseFromString(html, 'text/html').body.innerHTML;
  window.DeckRemoteCrypto = {
    randomId: () => 'test-id',
    encryptJson: async (_secret, _context, value) => value,
    decryptJson: async (_secret, _context, value) => value,
  };
  for (const target of [window, document]) {
    const original = target.addEventListener.bind(target);
    vi.spyOn(target, 'addEventListener').mockImplementation((type, fn, options) => {
      listeners.push([target, type, fn, options]);
      original(type, fn, options);
    });
  }
});

afterEach(() => {
  for (const [target, type, fn, options] of listeners.splice(0)) target.removeEventListener(type, fn, options);
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete window.DeckRemoteCrypto;
});

function page() {
  const code = script.replace(/import .*connection-watchdog\.js';/, '')
    .replace('    boot();', '    return { state, connect, connectionWatchdog };');
  const api = new Function('createConnectionWatchdog', code)(createConnectionWatchdog);
  api.connect({ relayUrl: 'https://relay.example/remote/', desktopId: 'desktop', deviceId: 'phone', deviceSecret: 'secret' });
  return api;
}

async function authenticate(ws) {
  ws.open();
  await ws.receive({ type: 'relay:phone-ready', sessionId: 'relay-1' });
  const hello = ws.sent.find((msg) => msg.type === 'phone:connect');
  expect(hello.cipher).toMatchObject({ v: 2 });
  await ws.receive({ type: 'desktop:connected', cipher: { ok: true, v: 2, phoneNonce: hello.cipher.nonce, nonce: 'desktop-nonce' } });
  await vi.advanceTimersByTimeAsync(0);
}

describe('mobile page connection recovery', () => {
  it('replaces a silent socket on foreground and ignores its delayed close', async () => {
    const { state } = page();
    const old = state.ws;
    await authenticate(old);
    expect(state.connected).toBe(true);
    visible = false;
    await vi.advanceTimersByTimeAsync(300000);
    expect(state.ws).toBe(old);
    visible = true;
    document.dispatchEvent(new Event('visibilitychange'));
    const replacement = state.ws;
    expect(replacement).not.toBe(old);
    expect(state.connected).toBe(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(state.ws).toBe(replacement);
    await authenticate(replacement);
    expect(state.connected).toBe(true);
    expect(replacement.sent.some(msg => msg.cipher?.method === 'projects.list')).toBe(true);
  });

  it('requires a desktop answer, rather than an open relay socket, for heartbeat', async () => {
    const { state } = page();
    const old = state.ws;
    await authenticate(old);
    await vi.advanceTimersByTimeAsync(20000);
    expect(old.sent.some(msg => msg.cipher?.method === 'remote.ping')).toBe(true);
    await vi.advanceTimersByTimeAsync(40000);
    expect(state.ws).not.toBe(old);
    expect(state.connected).toBe(false);
  });

  it('recovers promptly on an online event while reconnect is pending', async () => {
    const { state } = page();
    await authenticate(state.ws);
    state.ws.close();
    await vi.advanceTimersByTimeAsync(0);
    expect(state.reconnectTimer).not.toBeNull();
    window.dispatchEvent(new Event('online'));
    const replacement = state.ws;
    expect(state.reconnectTimer).toBeNull();
    await authenticate(replacement);
    await vi.advanceTimersByTimeAsync(1500);
    expect(state.ws).toBe(replacement);
  });

  it('ignores delayed authentication from the old connection', async () => {
    const { state, connect } = page();
    const old = state.ws;
    old.open();
    const late = old.receive({ type: 'desktop:connected', cipher: { ok: true } });
    connect(state.creds);
    await late;
    expect(state.connected).toBe(false);
    expect(state.ws).not.toBe(old);
  });
});
