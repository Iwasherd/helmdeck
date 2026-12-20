// Fuzzy scoring of a path against a query (file search). Extracted from app.js (Stage A).
// Returns a score (higher = better) or -1 if not all query characters are found in order.
export function fuzzyScore(query, path) {
  const q = query.toLowerCase();
  const p = path.toLowerCase();
  let qi = 0;
  let score = 0;
  let lastIdx = -1;
  const base = p.slice(p.lastIndexOf('/') + 1);
  for (let i = 0; i < p.length && qi < q.length; i++) {
    if (p[i] === q[qi]) {
      score += (i === lastIdx + 1) ? 3 : 1; // bonus for consecutive matches
      lastIdx = i;
      qi++;
    }
  }
  if (qi < q.length) return -1; // not all characters found
  if (base.includes(q)) score += 15; // substring in the file name
  score -= path.length * 0.02; // shorter path — higher
  return score;
}
