// Pure logic for parsing unified-diff and building revert patches.
// Extracted from renderer/app.js (Stage A of the migration). For now app.js is a classic
// script and keeps its own inline copy; once Vite is wired in (app.js becomes ESM),
// app.js will import exactly these functions and the inline copies will be removed.

/**
 * Parses the `git diff` text of a single file into header + hunks.
 * @param {string} diffText
 * @returns {{ header: string[], hunks: Array<{header:string, lines:string[], oldStart:number, newStart:number}> }}
 */
export function parseDiffFile(diffText) {
  const lines = String(diffText || '').split('\n');
  const header = [];
  const hunks = [];
  let cur = null;
  let i = 0;
  for (; i < lines.length; i++) {
    if (lines[i].startsWith('@@')) break;
    if (lines[i] !== '') header.push(lines[i]);
  }
  for (; i < lines.length; i++) {
    const l = lines[i];
    if (l.startsWith('@@')) {
      const m = l.match(/@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/);
      cur = { header: l, lines: [], oldStart: m ? +m[1] : 1, newStart: m ? +m[3] : 1 };
      hunks.push(cur);
    } else if (cur) {
      if (l === '' && i === lines.length - 1) continue; // trailing empty element from split
      cur.lines.push(l);
    }
  }
  return { header, hunks };
}

/**
 * Builds a unified patch to revert ONE change block inside a hunk,
 * keeping the rest of the file's changes (other '+' → context, other '-' dropped).
 * Applied in reverse: `git apply -R`.
 * @param {{header:string[]}} parsed — result of parseDiffFile
 * @param {{lines:string[], oldStart:number, newStart:number}} hunk
 * @param {number[]} blockIdx — indices of the target block's lines in hunk.lines
 * @returns {string} patch text
 */
export function buildRevertPatch(parsed, hunk, blockIdx) {
  const set = new Set(blockIdx);
  const body = [];
  hunk.lines.forEach((l, idx) => {
    const t = l[0];
    if (t === ' ') body.push(l);
    else if (t === '\\') body.push(l);                 // "\ No newline at end of file"
    else if (set.has(idx)) body.push(l);               // target block: keep +/- as is
    else if (t === '+') body.push(' ' + l.slice(1));   // other added line → context
    // other removed ('-') line — skip
  });
  return parsed.header.join('\n') + '\n' +
    `@@ -${hunk.oldStart},0 +${hunk.newStart},0 @@\n` +
    body.join('\n') + '\n';
}
