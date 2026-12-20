// Stable content hash of a chat bubble. Record ids are a per-run counter, so topic
// references identify messages by `cls + normalized text` instead.

// Trim and unify line endings; inner whitespace runs are kept on purpose.
export function normalizeRecordText(text) {
  return String(text ?? '').replace(/\r\n?/g, '\n').trim();
}

// FNV-1a 32-bit over UTF-16 code units, returned as 8 lowercase hex chars.
export function recordHash(cls, text) {
  const input = `${cls}\n${normalizeRecordText(text)}`;
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}
