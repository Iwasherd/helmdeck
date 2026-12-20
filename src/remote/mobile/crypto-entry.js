import { gcm } from '@noble/ciphers/aes.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { utf8ToBytes } from '@noble/hashes/utils.js';

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function randomBytes(length) {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return bytes;
}

function b64url(bytes) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
}

function unb64url(value) {
  let text = String(value || '').replaceAll('-', '+').replaceAll('_', '/');
  text += '='.repeat((4 - (text.length % 4)) % 4);
  return Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
}

function keyFor(secret, context) {
  return sha256(utf8ToBytes(`${context}:${secret}`));
}

function randomId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const bytes = randomBytes(16);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function encryptJson(secret, context, payload) {
  const iv = randomBytes(12);
  const cipher = gcm(keyFor(secret, context), iv, encoder.encode(context));
  const sealed = cipher.encrypt(encoder.encode(JSON.stringify(payload)));
  return {
    alg: 'A256GCM',
    iv: b64url(iv),
    data: b64url(sealed.slice(0, -16)),
    tag: b64url(sealed.slice(-16)),
  };
}

function decryptJson(secret, context, box) {
  if (!box || box.alg !== 'A256GCM') throw new Error('Unsupported encrypted payload');
  const cipher = gcm(keyFor(secret, context), unb64url(box.iv), encoder.encode(context));
  const sealed = new Uint8Array([...unb64url(box.data), ...unb64url(box.tag)]);
  return JSON.parse(decoder.decode(cipher.decrypt(sealed)));
}

window.DeckRemoteCrypto = {
  randomId,
  encryptJson,
  decryptJson,
};
