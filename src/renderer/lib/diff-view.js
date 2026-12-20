// Transform parsed-diff (from parseDiffFile) into a structure for rendering.
// Pure logic (Stage E): hunks → items (context lines and change blocks
// with blockIdx for per-hunk revert). Line numbering is computed here.

export function buildDiffView(parsed) {
  const hunks = [];
  for (const hunk of parsed.hunks) {
    let oldLn = hunk.oldStart, newLn = hunk.newStart;
    const items = [];
    const L = hunk.lines;
    let j = 0;
    while (j < L.length) {
      const t = L[j][0];
      if (t === '+' || t === '-') {
        const blockIdx = [];
        const rows = [];
        while (j < L.length && (L[j][0] === '+' || L[j][0] === '-')) {
          const bl = L[j];
          if (bl[0] === '+') rows.push({ cls: 'add', o: '', n: newLn++, sign: '+', code: bl.slice(1) });
          else rows.push({ cls: 'del', o: oldLn++, n: '', sign: '-', code: bl.slice(1) });
          blockIdx.push(j);
          j++;
        }
        items.push({ kind: 'block', blockIdx, rows });
      } else {
        if (L[j].startsWith('\\')) { j++; continue; } // "\ No newline at end of file"
        const text = L[j].startsWith(' ') ? L[j].slice(1) : L[j];
        items.push({ kind: 'ctx', row: { cls: 'ctx', o: oldLn++, n: newLn++, sign: ' ', code: text } });
        j++;
      }
    }
    hunks.push({ header: hunk.header, items });
  }
  return hunks;
}

// Count +/− across the whole file.
export function diffStat(parsed) {
  let add = 0, del = 0;
  for (const h of parsed.hunks) {
    for (const l of h.lines) { if (l[0] === '+') add++; else if (l[0] === '-') del++; }
  }
  return { add, del };
}
