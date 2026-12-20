import { describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { createReplayWindow, decryptJson, encryptJson, sessionContext } from '../shared/remote-crypto.js';
import {
  chunkRelayMessage,
  REMOTE_DIRECT_FRAME_BYTES,
  REMOTE_FRAME_LIMIT_BYTES,
  RemoteRelayClient,
} from './remote-relay-client.js';

function fakeSocket() {
  const calls = { ping: 0, terminate: 0 };
  return {
    calls,
    readyState: WebSocket.OPEN,
    ping: () => { calls.ping += 1; },
    terminate: () => { calls.terminate += 1; },
  };
}

function clientWith({ secret = null } = {}) {
  const sent = [];
  const remoteManager = {
    deviceSecret: () => secret,
    connectDevice: () => ({ sessionId: 'session-1' }),
  };
  const client = new RemoteRelayClient({ remoteManager });
  client.send = (message) => sent.push(message);
  return { client, sent };
}

const PHONE_NONCE = 'phone-nonce-0123456789';

// Runs the v2 handshake and returns the session context both sides now use.
async function connectPhone(client, sent, relaySessionId = 'phone-1') {
  await client.handleConnect({
    relaySessionId, deviceId: 'device-1',
    cipher: encryptJson('trusted-secret', 'device:device-1', { userAgent: 'test', v: 2, nonce: PHONE_NONCE }),
  });
  const ack = decryptJson('trusted-secret', 'device:device-1', sent.shift().cipher);
  expect(ack).toMatchObject({ ok: true, v: 2, phoneNonce: PHONE_NONCE });
  return sessionContext('device-1', PHONE_NONCE, ack.nonce);
}

function rpcFrame(context, payload, relaySessionId = 'phone-1') {
  return { relaySessionId, deviceId: 'device-1', cipher: encryptJson('trusted-secret', context, payload) };
}

describe('RemoteRelayClient', () => {
  it('answers authenticated phone heartbeat RPCs through the desktop', async () => {
    const { client, sent } = clientWith({ secret: 'trusted-secret' });
    const context = await connectPhone(client, sent);
    await client.handleRpc(rpcFrame(context, { id: 'heartbeat-1', method: 'remote.ping', seq: 1 }));
    expect(sent[0]).toMatchObject({ type: 'desktop:rpc-result', toSessionId: 'phone-1' });
    expect(decryptJson('trusted-secret', context, sent[0].cipher)).toEqual({ id: 'heartbeat-1', result: { ok: true }, error: null, seq: 1 });
  });

  it('runs a replayed RPC only once and rejects RPCs from an older connection', async () => {
    const { client, sent } = clientWith({ secret: 'trusted-secret' });
    let runs = 0;
    client.handlers = { 'session.send': async () => { runs += 1; return { ok: true }; } };
    const first = await connectPhone(client, sent);
    const frame = rpcFrame(first, { id: 'r1', method: 'session.send', seq: 1 });
    await client.handleRpc(frame);
    await client.handleRpc(frame);
    expect(runs).toBe(1);

    sent.length = 0;
    await connectPhone(client, sent);
    await client.handleRpc(frame);
    expect(runs).toBe(1);
    expect(sent[0]).toMatchObject({ type: 'desktop:error', code: 'auth-failed' });
  });

  it('asks an old phone app to update instead of opening a session', async () => {
    const { client, sent } = clientWith({ secret: 'trusted-secret' });
    await client.handleConnect({
      relaySessionId: 'phone-1', deviceId: 'device-1',
      cipher: encryptJson('trusted-secret', 'device:device-1', { userAgent: 'old' }),
    });
    expect(sent[0]).toMatchObject({ type: 'desktop:error', code: 'update-required' });
    await client.handleRpc(rpcFrame('device:device-1', { id: 'r1', method: 'remote.ping', seq: 1 }));
    expect(sent[1]).toMatchObject({ type: 'desktop:error', code: 'not-connected' });
  });

  it('accepts each sequence number once, also out of order inside the window', () => {
    const window = createReplayWindow(4);
    expect([2, 1, 2, 3, 0, 1.5].map((seq) => window.accept(seq))).toEqual([true, true, false, true, false, false]);
    expect(window.accept(9)).toBe(true);
    expect(window.accept(5)).toBe(false);
    expect(window.accept(6)).toBe(true);
  });
  it('splits large encrypted envelopes into frames below 8 MB including base64', () => {
    const frames = chunkRelayMessage({
      type: 'desktop:rpc-result',
      toSessionId: 'phone-1',
      cipher: { data: 'x'.repeat(REMOTE_DIRECT_FRAME_BYTES + 1) },
    }, {
      chunkType: 'desktop:chunk',
      route: { toSessionId: 'phone-1' },
      transferId: 'transfer-1',
    });

    expect(frames.length).toBeGreaterThan(1);
    expect(frames.every((frame) => Buffer.byteLength(JSON.stringify(frame)) < REMOTE_FRAME_LIMIT_BYTES)).toBe(true);
    expect(frames[0]).toMatchObject({
      type: 'desktop:chunk',
      toSessionId: 'phone-1',
      transferId: 'transfer-1',
      index: 0,
      total: frames.length,
    });
  });

  it('reassembles phone chunks before dispatching the RPC', async () => {
    const { client } = clientWith({ secret: 'trusted-secret' });
    const original = {
      type: 'phone:rpc',
      deviceId: 'device-1',
      cipher: { data: 'x'.repeat(REMOTE_DIRECT_FRAME_BYTES + 1) },
    };
    const frames = chunkRelayMessage(original, {
      chunkType: 'phone:chunk',
      route: { desktopId: 'desktop-1', deviceId: 'device-1' },
      transferId: 'transfer-1',
    });
    let received = null;
    client.handleRpc = async (message) => { received = message; };

    for (const frame of frames.toReversed()) {
      await client.handleMessage(JSON.stringify({ ...frame, relaySessionId: 'phone-1' }));
    }

    expect(received).toEqual({ ...original, relaySessionId: 'phone-1' });
  });

  it('reports stale phone credentials instead of throwing', async () => {
    const { client, sent } = clientWith();

    await client.handleConnect({ relaySessionId: 'phone-1', deviceId: 'old-device', cipher: {} });

    expect(sent).toEqual([{
      type: 'desktop:error',
      code: 'unknown-device',
      message: 'This phone is no longer trusted. Pair it again.',
      toSessionId: 'phone-1',
    }]);
  });

  it('reports invalid phone secrets instead of throwing', async () => {
    const { client, sent } = clientWith({ secret: 'trusted-secret' });

    await client.handleConnect({
      relaySessionId: 'phone-1',
      deviceId: 'device-1',
      cipher: encryptJson('wrong-secret', 'device:device-1', { userAgent: 'test', v: 2, nonce: PHONE_NONCE }),
    });

    expect(sent).toEqual([{
      type: 'desktop:error',
      code: 'auth-failed',
      message: 'Phone credentials are invalid. Pair it again.',
      toSessionId: 'phone-1',
    }]);
  });

  it('pings a live relay socket on each heartbeat', () => {
    const { client } = clientWith();
    let now = 1_000;
    client.now = () => now;
    const ws = fakeSocket();
    client.ws = ws;
    client.markAlive();

    now += client.heartbeatIntervalMs; // still within the timeout window
    client.heartbeatTick();

    expect(ws.calls).toEqual({ ping: 1, terminate: 0 });
  });

  it('terminates a stale (half-open) relay socket past the heartbeat timeout', () => {
    const { client } = clientWith();
    let now = 1_000;
    client.now = () => now;
    const ws = fakeSocket();
    client.ws = ws;
    client.markAlive();

    now += client.heartbeatTimeoutMs + 1; // no pong/message arrived — socket is a zombie
    client.heartbeatTick();

    expect(ws.calls).toEqual({ ping: 0, terminate: 1 });
  });

  it('backs off exponentially between reconnect attempts', () => {
    const timeouts = [];
    const client = new RemoteRelayClient({
      remoteManager: { snapshot: () => ({ enabled: true }) },
    });
    client.url = 'https://relay.example/remote/';
    client.shouldReconnect = true;
    const realSetTimeout = globalThis.setTimeout;
    globalThis.setTimeout = (fn, delay) => { timeouts.push(delay); return { unref() {} }; };
    try {
      for (let i = 0; i < 4; i += 1) { client.scheduleReconnect(); client.reconnectTimer = null; }
    } finally {
      globalThis.setTimeout = realSetTimeout;
    }

    expect(timeouts).toEqual([2000, 4000, 8000, 16000]);
  });

  it('includes journal sequence metadata in desktop events', async () => {
    const { client, sent } = clientWith({ secret: 'trusted-secret' });
    const context = await connectPhone(client, sent);

    client.broadcastEvent('project-1', 'session:event', { text: 'hello' }, {
      sequence: 7,
      eventId: 'project-1:7',
    });

    const frame = sent[0];
    expect(decryptJson('trusted-secret', context, frame.cipher)).toEqual({
      projectId: 'project-1',
      event: 'session:event',
      data: { text: 'hello' },
      sequence: 7,
      eventId: 'project-1:7',
      seq: 1,
    });
  });
});
