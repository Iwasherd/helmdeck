import { WebSocket } from 'ws';
import {
  REMOTE_PROTOCOL_VERSION, createReplayWindow, decryptJson, deviceContext, encryptJson, isNonce, randomSecret, sessionContext,
} from '../shared/remote-crypto.js';

export const REMOTE_FRAME_LIMIT_BYTES = 8 * 1024 * 1024;
const REMOTE_FRAME_ENVELOPE_BYTES = 16 * 1024;
export const REMOTE_DIRECT_FRAME_BYTES = REMOTE_FRAME_LIMIT_BYTES - REMOTE_FRAME_ENVELOPE_BYTES;
// Chunk data is base64 encoded in the outer transport frame. Reserve 16 KB
// for JSON routing metadata and use only 3/4 of the remaining wire budget.
export const REMOTE_CHUNK_BYTES = Math.floor((REMOTE_FRAME_LIMIT_BYTES - REMOTE_FRAME_ENVELOPE_BYTES) * 3 / 4);
export const REMOTE_MAX_TRANSFER_BYTES = 32 * 1024 * 1024;
const REMOTE_MAX_TRANSFER_CHUNKS = 512;
const REMOTE_TRANSFER_TTL_MS = 2 * 60 * 1000;

export function chunkRelayMessage(message, {
  chunkType,
  route = {},
  transferId = randomSecret(12),
} = {}) {
  const encoded = Buffer.from(JSON.stringify(message), 'utf8');
  if (encoded.length <= REMOTE_DIRECT_FRAME_BYTES) return [message];
  if (!chunkType) throw new Error('Chunk type is required for a large relay message');
  if (encoded.length > REMOTE_MAX_TRANSFER_BYTES) throw new Error('Remote message is larger than 32 MB');
  const total = Math.ceil(encoded.length / REMOTE_CHUNK_BYTES);
  if (total > REMOTE_MAX_TRANSFER_CHUNKS) throw new Error('Remote message has too many chunks');
  const frames = [];
  for (let index = 0; index < total; index += 1) {
    frames.push({
      type: chunkType,
      ...route,
      transferId,
      index,
      total,
      data: encoded.subarray(index * REMOTE_CHUNK_BYTES, (index + 1) * REMOTE_CHUNK_BYTES).toString('base64'),
    });
  }
  return frames;
}

function normalizeRelayUrl(url) {
  const u = new URL(url);
  u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
  const base = u.pathname.replace(/\/+$/, '');
  u.pathname = `${base}/ws`;
  u.search = '';
  return u.toString();
}

function publicRelayUrl(url) {
  const u = new URL(url);
  u.protocol = u.protocol === 'wss:' ? 'https:' : u.protocol === 'ws:' ? 'http:' : u.protocol;
  u.pathname = u.pathname.endsWith('/') ? u.pathname : `${u.pathname}/`;
  u.search = '';
  return u.toString();
}

export class RemoteRelayClient {
  constructor({
    remoteManager, handlers = {}, emit = () => {}, log = () => {}, now = () => Date.now(),
    heartbeatIntervalMs = 20 * 1000, heartbeatTimeoutMs = 60 * 1000,
    reconnectBaseMs = 2000, reconnectMaxMs = 30 * 1000,
  } = {}) {
    this.remoteManager = remoteManager;
    this.handlers = handlers;
    this.emit = emit;
    this.log = log;
    this.now = now;
    this.heartbeatIntervalMs = heartbeatIntervalMs;
    this.heartbeatTimeoutMs = heartbeatTimeoutMs;
    this.reconnectBaseMs = reconnectBaseMs;
    this.reconnectMaxMs = reconnectMaxMs;
    this.ws = null;
    this.url = '';
    this.connected = false;
    this.reconnecting = false;
    this.shouldReconnect = false;
    this.reconnectTimer = null;
    this.reconnectAttempts = 0;
    // Client-side liveness. The relay pings us, but a half-open / black-holed socket
    // (laptop sleep, Wi-Fi roam, NAT rebind, silent relay drop) never delivers a `close`,
    // so without our own heartbeat the desktop stays a zombie — "connected" yet unreachable
    // — until a manual restart. We ping the relay and terminate if it goes silent, which
    // fires `close` and drives the existing reconnect path.
    this.heartbeatTimer = null;
    this.lastActivity = 0;
    this.relaySessions = new Map(); // relaySessionId -> { deviceId, sessionId }
    this.incomingTransfers = new Map();
  }

  status() {
    return {
      url: this.url,
      connected: this.connected,
      reconnecting: this.reconnecting,
      sessions: [...this.relaySessions.entries()].map(([relaySessionId, value]) => ({ relaySessionId, ...value })),
    };
  }

  connect(url, { reconnect = true, persist = true } = {}) {
    if (!url) throw new Error('Relay URL is required');
    this.stopSocket();
    this.url = publicRelayUrl(url);
    if (persist) this.remoteManager.setRelayUrl(this.url);
    this.shouldReconnect = reconnect;
    this.reconnecting = !this.connected;
    const ws = new WebSocket(normalizeRelayUrl(url));
    this.ws = ws;
    ws.on('open', () => {
      this.connected = true;
      this.reconnecting = false;
      this.reconnectAttempts = 0;
      this.markAlive();
      this.startHeartbeat();
      const snap = this.remoteManager.snapshot();
      this.send({ type: 'desktop:hello', desktopId: snap.desktopId, desktopPublicKey: snap.desktopPublicKey });
      this.emit({ type: 'relay-status', payload: this.status() });
    });
    ws.on('message', (raw) => {
      this.markAlive();
      this.handleMessage(raw).catch((err) => this.log('[remote-relay]', err?.message || err));
    });
    ws.on('pong', () => this.markAlive());
    ws.on('close', () => {
      this.stopHeartbeat();
      this.connected = false;
      this.ws = null;
      for (const value of this.relaySessions.values()) {
        if (value.sessionId) this.remoteManager.disconnect(value.sessionId, 'relay disconnected');
      }
      this.relaySessions.clear();
      this.emit({ type: 'relay-status', payload: this.status() });
      this.scheduleReconnect();
    });
    ws.on('error', (err) => {
      this.log('[remote-relay]', err?.message || err);
      this.emit({ type: 'relay-error', payload: String(err?.message || err) });
    });
    return this.status();
  }

  disconnect() {
    this.shouldReconnect = false;
    this.reconnecting = false;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.stopSocket();
    this.emit({ type: 'relay-status', payload: this.status() });
    return this.status();
  }

  stopSocket() {
    this.stopHeartbeat();
    if (this.ws) {
      try { this.ws.close(); } catch { /* ignore */ }
    }
    this.ws = null;
    this.connected = false;
    for (const value of this.relaySessions.values()) {
      if (value.sessionId) this.remoteManager.disconnect(value.sessionId, 'relay disconnected');
    }
    this.relaySessions.clear();
  }

  scheduleReconnect() {
    if (!this.shouldReconnect || !this.url || !this.remoteManager.snapshot().enabled) {
      this.reconnecting = false;
      return;
    }
    if (this.reconnectTimer) return;
    this.reconnecting = true;
    // Exponential backoff so a persistently unreachable relay is not hammered every 5s;
    // reset to the base delay on a successful open.
    const delay = Math.min(this.reconnectMaxMs, this.reconnectBaseMs * 2 ** this.reconnectAttempts);
    this.reconnectAttempts += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.shouldReconnect && this.remoteManager.snapshot().enabled) {
        try { this.connect(this.url, { reconnect: true, persist: false }); } catch { this.scheduleReconnect(); }
      }
    }, delay);
    this.reconnectTimer.unref?.();
  }

  markAlive() {
    this.lastActivity = this.now();
  }

  startHeartbeat() {
    this.stopHeartbeat();
    this.heartbeatTimer = setInterval(() => this.heartbeatTick(), this.heartbeatIntervalMs);
    this.heartbeatTimer.unref?.();
  }

  stopHeartbeat() {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = null;
  }

  // One heartbeat tick: terminate a socket that has gone silent past the timeout
  // (terminate → `close` → scheduleReconnect), otherwise ping to keep it verified.
  heartbeatTick() {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    if (this.now() - this.lastActivity > this.heartbeatTimeoutMs) {
      this.log('[remote-relay] heartbeat timeout — terminating stale relay socket');
      try { ws.terminate(); } catch { /* close handler cleans up */ }
      return;
    }
    try { ws.ping(); } catch { /* close handler cleans up */ }
  }

  // Called on OS resume / screen unlock: verify the socket immediately instead of waiting
  // for the next tick. A socket that survived sleep is usually half-open, so heartbeatTick
  // sees the stale lastActivity and terminates it, forcing a prompt reconnect.
  wake() {
    const ws = this.ws;
    if (ws && ws.readyState === WebSocket.OPEN) { this.heartbeatTick(); return; }
    if (this.shouldReconnect) { this.reconnectAttempts = 0; this.scheduleReconnect(); }
  }

  pairingPayload(pairing) {
    return {
      ...pairing,
      payload: {
        ...pairing.payload,
        relayUrl: this.url || null,
      },
    };
  }

  send(message) {
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    const frames = chunkRelayMessage(message, {
      chunkType: 'desktop:chunk',
      route: message.toSessionId ? { toSessionId: message.toSessionId } : {},
    });
    for (const frame of frames) this.ws.send(JSON.stringify(frame));
  }

  sendTo(relaySessionId, message) {
    this.send({ ...message, toSessionId: relaySessionId });
  }

  sendError(relaySessionId, code, message) {
    this.sendTo(relaySessionId, { type: 'desktop:error', code, message });
  }

  async handleMessage(raw) {
    const msg = JSON.parse(String(raw));
    if (msg.type === 'phone:chunk') {
      const complete = this.acceptChunk(msg);
      if (complete) await this.handleMessage(JSON.stringify({ ...complete, relaySessionId: msg.relaySessionId }));
      return;
    }
    if (msg.type === 'relay:desktop-ready') {
      this.emit({ type: 'relay-status', payload: this.status() });
      return;
    }
    if (msg.type === 'relay:phone-close') {
      const session = this.relaySessions.get(msg.relaySessionId);
      if (session?.sessionId) this.remoteManager.disconnect(session.sessionId, 'phone disconnected');
      this.relaySessions.delete(msg.relaySessionId);
      return;
    }
    if (msg.type === 'phone:pair') return this.handlePair(msg);
    if (msg.type === 'phone:connect') return this.handleConnect(msg);
    if (msg.type === 'phone:rpc') return this.handleRpc(msg);
  }

  acceptChunk(msg) {
    const transferId = String(msg.transferId || '');
    const relaySessionId = String(msg.relaySessionId || '');
    const index = Number(msg.index);
    const total = Number(msg.total);
    if (!transferId || !relaySessionId || !Number.isInteger(index) || !Number.isInteger(total)
      || index < 0 || index >= total || total < 1 || total > REMOTE_MAX_TRANSFER_CHUNKS) return null;

    const now = Date.now();
    for (const [key, transfer] of this.incomingTransfers) {
      if (now - transfer.updatedAt > REMOTE_TRANSFER_TTL_MS) this.incomingTransfers.delete(key);
    }
    const key = `${relaySessionId}:${transferId}`;
    let transfer = this.incomingTransfers.get(key);
    if (!transfer) {
      transfer = { total, chunks: new Map(), bytes: 0, updatedAt: now };
      this.incomingTransfers.set(key, transfer);
    }
    if (transfer.total !== total) {
      this.incomingTransfers.delete(key);
      return null;
    }
    const chunk = Buffer.from(String(msg.data || ''), 'base64');
    if (!transfer.chunks.has(index)) {
      transfer.bytes += chunk.length;
      if (transfer.bytes > REMOTE_MAX_TRANSFER_BYTES) {
        this.incomingTransfers.delete(key);
        return null;
      }
      transfer.chunks.set(index, chunk);
    }
    transfer.updatedAt = now;
    if (transfer.chunks.size !== total) return null;
    this.incomingTransfers.delete(key);
    const encoded = Buffer.concat(Array.from({ length: total }, (_, part) => transfer.chunks.get(part)));
    return JSON.parse(encoded.toString('utf8'));
  }

  async handlePair(msg) {
    const pairingSecret = this.remoteManager.pairingSecret(msg.pairingId);
    if (!pairingSecret) throw new Error('Pairing expired or unknown');
    const payload = decryptJson(pairingSecret, `pair:${msg.pairingId}`, msg.cipher);
    if (payload.pairingSecret !== pairingSecret) throw new Error('Invalid pairing secret');

    const deviceSecret = randomSecret();
    const device = this.remoteManager.trustDevice({
      pairingId: msg.pairingId,
      pairingSecret,
      name: payload.name,
      platform: payload.platform,
      publicKey: payload.publicKey,
      secret: deviceSecret,
    });
    // The phone opens its encrypted session with phone:connect right after pair-ok.
    this.sendTo(msg.relaySessionId, {
      type: 'desktop:pair-ok',
      deviceId: device.id,
      cipher: encryptJson(pairingSecret, `pair:${msg.pairingId}`, { deviceId: device.id, deviceSecret }),
    });
  }

  async handleConnect(msg) {
    const secret = this.remoteManager.deviceSecret(msg.deviceId);
    if (!secret) {
      this.sendError(msg.relaySessionId, 'unknown-device', 'This phone is no longer trusted. Pair it again.');
      return;
    }
    let payload;
    try {
      payload = decryptJson(secret, deviceContext(msg.deviceId), msg.cipher);
    } catch {
      this.sendError(msg.relaySessionId, 'auth-failed', 'Phone credentials are invalid. Pair it again.');
      return;
    }
    if (payload.v !== REMOTE_PROTOCOL_VERSION || !isNonce(payload.nonce)) {
      this.sendError(msg.relaySessionId, 'update-required', 'Update the Helmdeck phone app to connect.');
      return;
    }
    const connection = this.remoteManager.connectDevice(msg.deviceId, {
      transport: 'relay',
      userAgent: payload.userAgent,
      relaySessionId: msg.relaySessionId,
    });
    const desktopNonce = randomSecret(16);
    this.relaySessions.set(msg.relaySessionId, {
      deviceId: msg.deviceId,
      sessionId: connection.sessionId,
      context: sessionContext(msg.deviceId, payload.nonce, desktopNonce),
      inbound: createReplayWindow(),
      outSeq: 0,
    });
    this.sendTo(msg.relaySessionId, {
      type: 'desktop:connected',
      deviceId: msg.deviceId,
      cipher: encryptJson(secret, deviceContext(msg.deviceId), {
        ok: true, sessionId: connection.sessionId, v: REMOTE_PROTOCOL_VERSION, phoneNonce: payload.nonce, nonce: desktopNonce,
      }),
    });
  }

  // Encrypts one message for an established relay session and numbers it.
  sealFor(relay, secret, payload) {
    relay.outSeq += 1;
    return encryptJson(secret, relay.context, { ...payload, seq: relay.outSeq });
  }

  async handleRpc(msg) {
    const relay = this.relaySessions.get(msg.relaySessionId);
    const deviceId = relay?.deviceId;
    if (!relay?.context || (msg.deviceId && msg.deviceId !== deviceId)) {
      this.sendError(msg.relaySessionId, 'not-connected', 'Reconnect the phone.');
      return;
    }
    const secret = this.remoteManager.deviceSecret(deviceId);
    if (!secret) {
      this.sendError(msg.relaySessionId, 'unknown-device', 'This phone is no longer trusted. Pair it again.');
      return;
    }
    let request;
    try {
      request = decryptJson(secret, relay.context, msg.cipher);
    } catch {
      this.sendError(msg.relaySessionId, 'auth-failed', 'Phone credentials are invalid. Pair it again.');
      return;
    }
    if (!relay.inbound.accept(request.seq)) {
      this.log?.(`[remote] dropped a replayed or unnumbered RPC from ${deviceId}`);
      return;
    }
    let result = null;
    let error = null;
    try {
      if (request.method === 'remote.ping') result = { ok: true };
      else {
        const handler = this.handlers[request.method];
        if (!handler) throw new Error(`Unsupported remote method: ${request.method}`);
        result = await handler(request.params || {}, { deviceId, relaySessionId: msg.relaySessionId });
      }
    } catch (err) {
      error = err?.message || String(err);
    }
    this.sendTo(msg.relaySessionId, {
      type: 'desktop:rpc-result',
      deviceId,
      cipher: this.sealFor(relay, secret, { id: request.id, result, error }),
    });
  }

  broadcastEvent(projectId, event, data, metadata = {}) {
    for (const [relaySessionId, value] of this.relaySessions) {
      const secret = this.remoteManager.deviceSecret(value.deviceId);
      if (!secret || !value.context) continue;
      this.sendTo(relaySessionId, {
        type: 'desktop:event',
        deviceId: value.deviceId,
        cipher: this.sealFor(value, secret, {
          projectId,
          event,
          data,
          ...(metadata.sequence ? { sequence: metadata.sequence } : {}),
          ...(metadata.eventId ? { eventId: metadata.eventId } : {}),
        }),
      });
    }
  }
}
