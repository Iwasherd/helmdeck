import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export function randomSecret(bytes = 32) {
  return randomBytes(bytes).toString('base64url');
}

export function secretHash(secret) {
  return createHash('sha256').update(String(secret || ''), 'utf8').digest('hex');
}

export function verifySecret(secret, expectedHash) {
  const a = Buffer.from(secretHash(secret), 'hex');
  const b = Buffer.from(String(expectedHash || ''), 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

function keyFor(secret, context) {
  return createHash('sha256').update(`${context}:${secret}`, 'utf8').digest();
}

export function encryptJson(secret, context, payload) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyFor(secret, context), iv);
  cipher.setAAD(Buffer.from(String(context), 'utf8'));
  const data = Buffer.concat([
    cipher.update(JSON.stringify(payload), 'utf8'),
    cipher.final(),
  ]);
  return {
    alg: 'A256GCM',
    iv: iv.toString('base64url'),
    data: data.toString('base64url'),
    tag: cipher.getAuthTag().toString('base64url'),
  };
}

export function decryptJson(secret, context, box) {
  if (!box || box.alg !== 'A256GCM') throw new Error('Unsupported encrypted payload');
  const decipher = createDecipheriv('aes-256-gcm', keyFor(secret, context), Buffer.from(box.iv, 'base64url'));
  decipher.setAAD(Buffer.from(String(context), 'utf8'));
  decipher.setAuthTag(Buffer.from(box.tag, 'base64url'));
  const text = Buffer.concat([
    decipher.update(Buffer.from(box.data, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
  return JSON.parse(text);
}

// Protocol v2 (replay protection). phone:connect carries a fresh phone nonce, desktop:connected a
// fresh desktop nonce. Every later message of that connection is encrypted under a context that
// contains both nonces, so a ciphertext from an older connection cannot be decrypted, and it carries
// a per-direction sequence number, so a ciphertext cannot be accepted twice in the same connection.
export const REMOTE_PROTOCOL_VERSION = 2;
export const REPLAY_WINDOW = 1024;

export function deviceContext(deviceId) {
  return `device:${deviceId}`;
}

export function sessionContext(deviceId, phoneNonce, desktopNonce) {
  return `session:${deviceId}:${phoneNonce}:${desktopNonce}`;
}

export function isNonce(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{16,128}$/.test(value);
}

// Accepts each sequence number once. Chunked frames can complete out of order, so numbers inside
// the window below the highest one seen are still accepted the first time.
export function createReplayWindow(size = REPLAY_WINDOW) {
  const seen = new Set();
  let max = 0;
  return {
    accept(seq) {
      if (!Number.isSafeInteger(seq) || seq < 1 || seen.has(seq) || seq <= max - size) return false;
      seen.add(seq);
      if (seq > max) max = seq;
      for (const old of seen) if (old <= max - size) seen.delete(old);
      return true;
    },
  };
}
