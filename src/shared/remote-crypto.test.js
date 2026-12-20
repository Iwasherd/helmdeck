import { describe, expect, it } from 'vitest';
import { decryptJson, encryptJson, randomSecret, secretHash, verifySecret } from './remote-crypto.js';

describe('remote crypto', () => {
  it('roundtrips encrypted JSON with contextual AAD', () => {
    const secret = randomSecret();
    const box = encryptJson(secret, 'device:d1', { ok: true, text: 'hello' });

    expect(box.data).not.toContain('hello');
    expect(decryptJson(secret, 'device:d1', box)).toEqual({ ok: true, text: 'hello' });
    expect(() => decryptJson(secret, 'device:d2', box)).toThrow();
  });

  it('hashes and verifies device secrets', () => {
    const secret = randomSecret();
    const hash = secretHash(secret);

    expect(verifySecret(secret, hash)).toBe(true);
    expect(verifySecret(`${secret}x`, hash)).toBe(false);
  });
});
