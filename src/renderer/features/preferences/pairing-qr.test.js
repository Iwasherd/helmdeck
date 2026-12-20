import { describe, expect, it } from 'vitest';
import { pairingQrText } from './pairing-qr.js';

describe('phone pairing QR payload', () => {
  it('encodes the pairing payload as compact JSON for the mobile app', () => {
    const payload = {
      v: 1,
      type: 'deck-remote-pair',
      desktopId: 'desktop-1',
      pairingId: 'pairing-1',
      pairingSecret: 'secret-value',
      relayUrl: 'https://relay.example/remote/',
    };

    const encoded = pairingQrText(payload);

    expect(encoded).toBe(JSON.stringify(payload));
    expect(JSON.parse(encoded)).toEqual(payload);
  });

  it('rejects an empty payload', () => {
    expect(() => pairingQrText(null)).toThrow('Pairing payload is not available');
  });
});
