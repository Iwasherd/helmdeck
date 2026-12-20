import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it } from 'vitest';
import { FULL_CONTROL_SCOPES, RemoteManager } from './remote-manager.js';

let dir = null;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = null;
});

function manager() {
  dir = mkdtempSync(join(tmpdir(), 'deck-remote-'));
  let tick = 1_800_000_000_000;
  let seq = 0;
  return new RemoteManager({
    dataDir: dir,
    now: () => tick,
    id: () => `id-${++seq}`,
  });
}

describe('RemoteManager', () => {
  it('keeps desktop private key out of snapshots', () => {
    const snapshot = manager().snapshot();

    expect(snapshot.desktopId).toBeTruthy();
    expect(snapshot.desktopPublicKey).toBeTruthy();
    expect(JSON.stringify(snapshot)).not.toContain('privateKey');
  });

  it('creates pairings by default and blocks them after manual disable', () => {
    const remote = manager();

    expect(remote.snapshot().enabled).toBe(true);
    expect(remote.createPairing().payload.scopes).toEqual(FULL_CONTROL_SCOPES);
    expect(remote.setEnabled(false).enabled).toBe(false);
    expect(() => remote.createPairing()).toThrow('Remote access is disabled');
  });

  it('trusts a device only with a valid pairing secret', () => {
    const remote = manager();
    remote.setEnabled(true);
    const pairing = remote.createPairing();

    expect(() => remote.trustDevice({
      pairingId: pairing.id,
      pairingSecret: 'bad',
      name: 'Phone',
      publicKey: 'phone-public-key',
    })).toThrow('Invalid pairing secret');

    const device = remote.trustDevice({
      pairingId: pairing.id,
      pairingSecret: pairing.payload.pairingSecret,
      name: 'Phone',
      publicKey: 'phone-public-key',
      secret: 'device-secret',
    });

    expect(device).toMatchObject({ name: 'Phone', revokedAt: null });
    expect(device.secret).toBeUndefined();
    expect(device.secretHash).toBeUndefined();
    expect(remote.deviceSecret(device.id)).toBe('device-secret');
    expect(JSON.stringify(remote.snapshot())).not.toContain('device-secret');
    expect(remote.snapshot().devices).toHaveLength(1);
    expect(remote.snapshot().activePairings).toHaveLength(0);
  });

  it('shows active connections and disconnects them when a device is revoked', () => {
    const remote = manager();
    remote.setEnabled(true);
    const pairing = remote.createPairing();
    const device = remote.trustDevice({
      pairingId: pairing.id,
      pairingSecret: pairing.payload.pairingSecret,
      name: 'Pixel',
      publicKey: 'phone-public-key',
    });

    const connection = remote.connectDevice(device.id, { transport: 'relay', ip: '10.0.0.2' });
    expect(remote.snapshot().connections).toContainEqual(expect.objectContaining({
      sessionId: connection.sessionId,
      deviceId: device.id,
    }));

    const snapshot = remote.revokeDevice(device.id);
    expect(snapshot.connections).toHaveLength(0);
    expect(snapshot.devices[0].revokedAt).toBeTruthy();
    expect(() => remote.connectDevice(device.id)).toThrow('Device is not trusted');
  });

  it('lockdown disables remote access and revokes every trusted device', () => {
    const remote = manager();
    remote.setEnabled(true);
    const pairing = remote.createPairing();
    const device = remote.trustDevice({
      pairingId: pairing.id,
      pairingSecret: pairing.payload.pairingSecret,
      name: 'Phone',
      publicKey: 'phone-public-key',
    });
    remote.connectDevice(device.id);

    const snapshot = remote.lockdown();

    expect(snapshot.enabled).toBe(false);
    expect(snapshot.connections).toHaveLength(0);
    expect(snapshot.devices.every((item) => item.revokedAt)).toBe(true);
    expect(snapshot.audit[0].type).toBe('lockdown');
  });
});
