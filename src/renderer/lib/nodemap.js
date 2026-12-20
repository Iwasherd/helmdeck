// Safe parsing of a nodemap (JSON linking diagram nodes to code).
// Extracted from app.js (Stage A). Always returns an object.
export function parseNodemap(text) {
  if (!text) return {};
  try { const o = JSON.parse(text); return (o && typeof o === 'object') ? o : {}; }
  catch { return {}; }
}
