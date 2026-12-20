import { describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { RemoteRelayClient } from '../main/remote-relay-client.js';
import { decryptJson, encryptJson, sessionContext } from '../shared/remote-crypto.js';
import {
  createRemoteRelayServer,
  DEFAULT_MAX_PAYLOAD_BYTES,
} from './relay-server.js';

function opened(ws) {
  return new Promise((resolve, reject) => {
    ws.once('open', resolve);
    ws.once('error', reject);
  });
}

function closed(ws) {
  return new Promise((resolve) => ws.once('close', resolve));
}

function nextMessage(ws) {
  return new Promise((resolve, reject) => {
    ws.once('message', (raw) => resolve(JSON.parse(String(raw))));
    ws.once('error', reject);
  });
}

async function withRelay(options, run) {
  const relay = await createRemoteRelayServer(options).listen({ port: 0, host: '127.0.0.1' });
  try {
    await run(relay);
  } finally {
    for (const client of relay.wss.clients) client.terminate();
    await relay.close();
  }
}

describe('remote relay resilience', () => {
  it('serves the mobile connection watchdog through the relay prefix', async () => {
    await withRelay({}, async ({ port }) => {
      const response = await fetch(`http://127.0.0.1:${port}/remote/connection-watchdog.js`);
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toContain('javascript');
      expect(await response.text()).toContain('export function createConnectionWatchdog');
    });
  });

  it('carries an encrypted phone heartbeat to Helmdeck and back', async () => {
    await withRelay({}, async ({ port }) => {
      const client = new RemoteRelayClient({ remoteManager: {
        setRelayUrl: () => {},
        snapshot: () => ({ enabled: true, desktopId: 'heartbeat-desktop' }),
        deviceSecret: () => 'trusted-secret',
        connectDevice: () => ({ sessionId: 'trusted-session' }),
        disconnect: () => {},
      } });
      try {
        client.connect(`http://127.0.0.1:${port}/remote/`);
        await nextMessage(client.ws);
        const phone = new WebSocket(`ws://127.0.0.1:${port}/remote/ws`);
        await opened(phone);
        let reply = nextMessage(phone);
        phone.send(JSON.stringify({ type: 'phone:hello', desktopId: 'heartbeat-desktop' }));
        await reply;
        reply = nextMessage(phone);
        phone.send(JSON.stringify({
          type: 'phone:connect', deviceId: 'trusted-phone',
          cipher: encryptJson('trusted-secret', 'device:trusted-phone', { userAgent: 'test', v: 2, nonce: 'phone-nonce-0123456789' }),
        }));
        const connected = await reply;
        expect(connected.type).toBe('desktop:connected');
        const { nonce } = decryptJson('trusted-secret', 'device:trusted-phone', connected.cipher);
        const context = sessionContext('trusted-phone', 'phone-nonce-0123456789', nonce);
        reply = nextMessage(phone);
        phone.send(JSON.stringify({
          type: 'phone:rpc', deviceId: 'trusted-phone',
          cipher: encryptJson('trusted-secret', context, { id: 'ping-1', method: 'remote.ping', seq: 1 }),
        }));
        const ack = await reply;
        expect(ack.type).toBe('desktop:rpc-result');
        expect(decryptJson('trusted-secret', context, ack.cipher)).toEqual({ id: 'ping-1', result: { ok: true }, error: null, seq: 1 });
        phone.close();
      } finally {
        client.disconnect();
      }
    });
  });

  it('caps public relay frames at 8 MB', () => {
    expect(DEFAULT_MAX_PAYLOAD_BYTES).toBe(8 * 1024 * 1024);
  });

  it('keeps serving after a peer exceeds maxPayload', async () => {
    await withRelay({ maxPayload: 256 }, async ({ port }) => {
      const oversized = new WebSocket(`ws://127.0.0.1:${port}/remote/ws`);
      await opened(oversized);
      const didClose = closed(oversized);
      oversized.send(JSON.stringify({ type: 'desktop:hello', desktopId: 'too-large', pad: 'x'.repeat(1024) }));
      await didClose;

      const health = await fetch(`http://127.0.0.1:${port}/remote/health`);
      expect(health.status).toBe(200);

      const healthy = new WebSocket(`ws://127.0.0.1:${port}/remote/ws`);
      await opened(healthy);
      const ready = nextMessage(healthy);
      healthy.send(JSON.stringify({ type: 'desktop:hello', desktopId: 'healthy' }));
      await expect(ready).resolves.toMatchObject({ type: 'relay:desktop-ready' });
      healthy.close();
    });
  });

  it('uses ping/pong traffic to keep idle peers alive', async () => {
    await withRelay({ idleTimeoutMs: 1500, heartbeatIntervalMs: 1000 }, async ({ port }) => {
      const desktop = new WebSocket(`ws://127.0.0.1:${port}/remote/ws`);
      await opened(desktop);
      const ready = nextMessage(desktop);
      desktop.send(JSON.stringify({ type: 'desktop:hello', desktopId: 'idle-desktop' }));
      await ready;
      await new Promise((resolve) => setTimeout(resolve, 2600));
      expect(desktop.readyState).toBe(WebSocket.OPEN);
      desktop.close();
    });
  }, 6000);
});
