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
