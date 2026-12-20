import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { secretHash } from '../shared/remote-crypto.js';

export const FULL_CONTROL_SCOPES = [
  'projects:read',
  'files:read',
  'files:write',
  'chat:read',
  'chat:send',
  'terminal:use',
  'permissions:approve',
  'tools:run',
];

const DEFAULT_STATE = {
  version: 1,
  enabled: true,
  manuallyDisabled: false,
  relayUrl: '',
  identity: null,
  devices: [],
  audit: [],
};

function normalizeRelayUrl(value) {
  const text = safeString(value, DEFAULT_STATE.relayUrl);
  try {
    const url = new URL(text);
    const host = url.hostname;
    if (!host || host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0' || host.endsWith('.local')) {
      return DEFAULT_STATE.relayUrl;
    }
    return text;
  } catch {
    return DEFAULT_STATE.relayUrl;
  }
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function publicDevice(device) {
  const { secret, secretHash: _secretHash, ...rest } = device;
  return rest;
}

function safeString(value, fallback = '') {
  return String(value || fallback).trim().slice(0, 160);
}

function nowIso(now) {
  return new Date(now()).toISOString();
}

function base64url(bytes) {
  return randomBytes(bytes).toString('base64url');
}

function createIdentity() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return {
    id: randomUUID(),
    publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64url'),
    privateKey: privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64url'),
    createdAt: new Date().toISOString(),
  };
}

export class RemoteManager {
  constructor({ dataDir, now = () => Date.now(), emit = () => {}, id = randomUUID } = {}) {
    this.dataDir = dataDir;
    this.now = now;
    this.emit = emit;
    this.id = id;
    this.state = null;
    this.pairings = new Map();
    this.connections = new Map();
  }

  filePath() {
    const dir = typeof this.dataDir === 'function' ? this.dataDir() : this.dataDir;
    if (!dir) throw new Error('RemoteManager dataDir is required');
    return join(dir, 'remote-access.json');
  }

  load() {
    if (this.state) return this.state;
    try {
      this.state = JSON.parse(readFileSync(this.filePath(), 'utf8'));
    } catch {
      this.state = clone(DEFAULT_STATE);
    }
    if (!this.state.identity) this.state.identity = createIdentity();
    const hadManualPolicy = typeof this.state.manuallyDisabled === 'boolean';
    if (!hadManualPolicy && this.state.enabled === false) this.state.enabled = true;
    if (typeof this.state.enabled !== 'boolean') this.state.enabled = true;
    if (!hadManualPolicy) this.state.manuallyDisabled = false;
    this.state.relayUrl = normalizeRelayUrl(this.state.relayUrl);
    if (!Array.isArray(this.state.devices)) this.state.devices = [];
    if (!Array.isArray(this.state.audit)) this.state.audit = [];
    this.save();
    return this.state;
  }

  save() {
    const file = this.filePath();
    const dir = dirname(file);
    if (dir && !existsSync(dir)) mkdirSync(dir, { recursive: true });
    writeFileSync(file, JSON.stringify(this.state || DEFAULT_STATE, null, 2));
  }

  snapshot() {
    const state = this.load();
    this.prunePairings();
    return {
      enabled: !!state.enabled,
      manuallyDisabled: !!state.manuallyDisabled,
      relayUrl: state.relayUrl || DEFAULT_STATE.relayUrl,
      desktopId: state.identity.id,
      desktopPublicKey: state.identity.publicKey,
      devices: state.devices.map(publicDevice),
      connections: [...this.connections.values()].map((connection) => ({ ...connection })),
      activePairings: [...this.pairings.values()].map(({ secret, ...pairing }) => ({ ...pairing })),
      audit: state.audit.slice(-50).reverse(),
    };
  }

  setEnabled(enabled) {
    const state = this.load();
    state.enabled = !!enabled;
    state.manuallyDisabled = !state.enabled;
    if (!state.enabled) {
      this.pairings.clear();
      for (const sessionId of [...this.connections.keys()]) this.disconnect(sessionId, 'remote disabled');
    }
    this.record(state.enabled ? 'remote_enabled' : 'remote_disabled');
    this.save();
    this.broadcast('snapshot', this.snapshot());
    return this.snapshot();
  }

  relayUrl() {
    return this.load().relayUrl || DEFAULT_STATE.relayUrl;
  }

  setRelayUrl(url) {
    const state = this.load();
    state.relayUrl = normalizeRelayUrl(url);
    this.record('relay_url_set', { relayUrl: state.relayUrl });
    this.save();
    this.broadcast('snapshot', this.snapshot());
    return state.relayUrl;
  }

  createPairing({ expiresInMs = 5 * 60 * 1000 } = {}) {
    const state = this.load();
    if (!state.enabled) throw new Error('Remote access is disabled');
    const pairing = {
      id: this.id(),
      code: String(Math.floor(100000 + Math.random() * 900000)),
      secret: base64url(32),
      createdAt: nowIso(this.now),
      expiresAt: new Date(this.now() + expiresInMs).toISOString(),
    };
    this.pairings.set(pairing.id, pairing);
    this.record('pairing_created', { pairingId: pairing.id, expiresAt: pairing.expiresAt });
    this.save();
    this.broadcast('snapshot', this.snapshot());
    return {
      id: pairing.id,
      code: pairing.code,
      expiresAt: pairing.expiresAt,
      payload: {
        v: 1,
        type: 'deck-remote-pair',
        desktopId: state.identity.id,
        desktopPublicKey: state.identity.publicKey,
        pairingId: pairing.id,
        pairingSecret: pairing.secret,
        scopes: FULL_CONTROL_SCOPES,
      },
    };
  }

  trustDevice({ pairingId, pairingSecret, name, platform = 'web', publicKey, secret = null, scopes = FULL_CONTROL_SCOPES } = {}) {
    const state = this.load();
    const pairing = this.pairings.get(pairingId);
    if (!state.enabled) throw new Error('Remote access is disabled');
    if (!pairing || Date.parse(pairing.expiresAt) <= this.now()) throw new Error('Pairing expired');
    if (pairing.secret !== pairingSecret) throw new Error('Invalid pairing secret');
    if (!safeString(publicKey)) throw new Error('Device public key is required');

    const allowedScopes = Array.isArray(scopes) ? scopes.filter((scope) => FULL_CONTROL_SCOPES.includes(scope)) : [];
    const device = {
      id: this.id(),
      name: safeString(name, 'Phone'),
      platform: safeString(platform, 'web'),
      publicKey: safeString(publicKey),
      secret: secret ? String(secret) : null,
      secretHash: secret ? secretHash(secret) : null,
      scopes: allowedScopes.length ? allowedScopes : FULL_CONTROL_SCOPES,
      createdAt: nowIso(this.now),
      lastSeenAt: null,
      revokedAt: null,
    };
    state.devices.push(device);
    this.pairings.delete(pairing.id);
    this.record('device_trusted', { deviceId: device.id, name: device.name, platform: device.platform });
    this.save();
    this.broadcast('snapshot', this.snapshot());
    return publicDevice(device);
  }

  pairingSecret(pairingId) {
    this.prunePairings();
    return this.pairings.get(pairingId)?.secret || null;
  }

  deviceSecret(deviceId) {
    const device = this.load().devices.find((item) => item.id === deviceId);
    if (!device || device.revokedAt) return null;
    return device.secret || null;
  }

  deviceById(deviceId, { includeSecret = false } = {}) {
    const device = this.load().devices.find((item) => item.id === deviceId);
    if (!device) return null;
    return includeSecret ? { ...device } : publicDevice(device);
  }

  connectionBySession(sessionId) {
    const connection = this.connections.get(sessionId);
    return connection ? { ...connection } : null;
  }

  revokeDevice(deviceId) {
    const state = this.load();
    const device = state.devices.find((item) => item.id === deviceId);
    if (!device) throw new Error('Device not found');
    if (!device.revokedAt) device.revokedAt = nowIso(this.now);
    for (const connection of [...this.connections.values()]) {
      if (connection.deviceId === deviceId) this.disconnect(connection.sessionId, 'device revoked');
    }
    this.record('device_revoked', { deviceId });
    this.save();
    this.broadcast('snapshot', this.snapshot());
    return this.snapshot();
  }

  connectDevice(deviceId, meta = {}) {
    const state = this.load();
    const device = state.devices.find((item) => item.id === deviceId);
    if (!state.enabled) throw new Error('Remote access is disabled');
    if (!device || device.revokedAt) throw new Error('Device is not trusted');

    const connection = {
      sessionId: this.id(),
      deviceId,
      name: device.name,
      connectedAt: nowIso(this.now),
      lastSeenAt: nowIso(this.now),
      transport: safeString(meta.transport, 'relay'),
      ip: safeString(meta.ip),
      userAgent: safeString(meta.userAgent),
    };
    device.lastSeenAt = connection.connectedAt;
    this.connections.set(connection.sessionId, connection);
    this.record('device_connected', { deviceId, sessionId: connection.sessionId, transport: connection.transport });
    this.save();
    this.broadcast('snapshot', this.snapshot());
    return connection;
  }

  disconnect(sessionId, reason = 'user disconnected') {
    const connection = this.connections.get(sessionId);
    if (!connection) return this.snapshot();
    this.connections.delete(sessionId);
    this.record('device_disconnected', { deviceId: connection.deviceId, sessionId, reason });
    this.save();
    this.broadcast('snapshot', this.snapshot());
    return this.snapshot();
  }

  lockdown() {
    const state = this.load();
    state.enabled = false;
    this.pairings.clear();
    for (const connection of [...this.connections.values()]) {
      this.connections.delete(connection.sessionId);
    }
    const revokedAt = nowIso(this.now);
    for (const device of state.devices) {
      if (!device.revokedAt) device.revokedAt = revokedAt;
    }
    this.record('lockdown', { revokedDevices: state.devices.length });
    this.save();
    this.broadcast('snapshot', this.snapshot());
    return this.snapshot();
  }

  record(type, details = {}) {
    const state = this.load();
    state.audit.push({ id: this.id(), at: nowIso(this.now), type, details });
    if (state.audit.length > 200) state.audit = state.audit.slice(-200);
  }

  prunePairings() {
    const now = this.now();
    for (const [id, pairing] of this.pairings) {
      if (Date.parse(pairing.expiresAt) <= now) this.pairings.delete(id);
    }
  }

  broadcast(type, payload) {
    this.emit({ type, payload });
  }
}
