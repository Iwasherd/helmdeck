// Token number formatting. Extracted from app.js (Stage C).
export function fmtTok(n) {
  if (n >= 1000) return `${(n / 1000).toFixed(n >= 100000 ? 0 : 1)}k`;
  return String(n);
}

// Rough token estimate from characters (~4 chars/token).
export const estTokens = (chars) => Math.round((chars || 0) / 4);
