import { describe, it, expect } from 'vitest';
import { parseDiffFile, buildRevertPatch } from './diff.js';

const SAMPLE = `diff --git a/foo.js b/foo.js
index 1111111..2222222 100644
--- a/foo.js
+++ b/foo.js
@@ -1,4 +1,5 @@
 const a = 1;
-const b = 2;
+const b = 20;
+const c = 3;
 const d = 4;
@@ -10,2 +11,2 @@
-old line
+new line
`;

describe('parseDiffFile', () => {
  it('splits header from hunks', () => {
    const { header, hunks } = parseDiffFile(SAMPLE);
    expect(header).toEqual([
      'diff --git a/foo.js b/foo.js',
      'index 1111111..2222222 100644',
      '--- a/foo.js',
      '+++ b/foo.js',
    ]);
    expect(hunks).toHaveLength(2);
  });

  it('captures hunk start lines from the @@ header', () => {
    const { hunks } = parseDiffFile(SAMPLE);
    expect(hunks[0].oldStart).toBe(1);
    expect(hunks[0].newStart).toBe(1);
    expect(hunks[1].oldStart).toBe(10);
    expect(hunks[1].newStart).toBe(11);
  });

  it('keeps context/+/- lines in order, drops trailing empty split element', () => {
    const { hunks } = parseDiffFile(SAMPLE);
    expect(hunks[0].lines).toEqual([
      ' const a = 1;',
      '-const b = 2;',
      '+const b = 20;',
      '+const c = 3;',
      ' const d = 4;',
    ]);
    // the last hunk must not carry the trailing '' from split
    expect(hunks[1].lines).toEqual(['-old line', '+new line']);
  });

  it('handles empty / non-diff input gracefully', () => {
    expect(parseDiffFile('')).toEqual({ header: [], hunks: [] });
    expect(parseDiffFile(null)).toEqual({ header: [], hunks: [] });
  });

  it('defaults start lines to 1 when @@ header is malformed', () => {
    const { hunks } = parseDiffFile('--- a/x\n+++ b/x\n@@ bogus @@\n+line\n');
    expect(hunks[0].oldStart).toBe(1);
    expect(hunks[0].newStart).toBe(1);
  });
});

describe('buildRevertPatch', () => {
  it('reverts a single block, preserving other changes in the same hunk', () => {
    const parsed = parseDiffFile(SAMPLE);
    const hunk = parsed.hunks[0];
    // target block is the change to b (indices 1 and 2: '-const b = 2;' and '+const b = 20;')
    const patch = buildRevertPatch(parsed, hunk, [1, 2]);
    const lines = patch.split('\n');
    // file header preserved
    expect(lines.slice(0, 4)).toEqual(parsed.header);
    // synthetic hunk header with recount zeros
    expect(patch).toContain('@@ -1,0 +1,0 @@');
    // target block stays as +/-
    expect(patch).toContain('-const b = 2;');
    expect(patch).toContain('+const b = 20;');
    // other added '+const c = 3;' became context (leading space)
    expect(patch).toContain(' const c = 3;');
    expect(patch).not.toContain('+const c = 3;');
  });

  it('drops other blocks\' removed lines and keeps context', () => {
    const parsed = parseDiffFile(SAMPLE);
    const hunk = parsed.hunks[0];
    // target block is only the addition of c (index 3)
    const patch = buildRevertPatch(parsed, hunk, [3]);
    expect(patch).toContain('+const c = 3;');     // target block as is
    expect(patch).toContain(' const b = 20;');    // other '+' → context
    expect(patch).not.toContain('-const b = 2;'); // other '-' dropped
    expect(patch).toContain(' const a = 1;');     // regular context preserved
    expect(patch).toContain(' const d = 4;');
  });
});
