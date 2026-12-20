import { describe, it, expect } from 'vitest';
import { parseDiffFile } from './diff.js';
import { buildDiffView, diffStat } from './diff-view.js';

const SAMPLE = `--- a/foo.js
+++ b/foo.js
@@ -1,4 +1,5 @@
 const a = 1;
-const b = 2;
+const b = 20;
+const c = 3;
 const d = 4;
`;

describe('buildDiffView', () => {
  const parsed = parseDiffFile(SAMPLE);
  const view = buildDiffView(parsed);

  it('produces one hunk with header', () => {
    expect(view).toHaveLength(1);
    expect(view[0].header).toContain('@@');
  });

  it('groups consecutive +/- into a block with blockIdx + numbered rows', () => {
    const items = view[0].items;
    // ctx(a=1), block(b/-, b/+, c/+), ctx(d=4)
    expect(items[0]).toMatchObject({ kind: 'ctx' });
    expect(items[0].row).toMatchObject({ cls: 'ctx', o: 1, n: 1, code: 'const a = 1;' });
    const block = items[1];
    expect(block.kind).toBe('block');
    expect(block.blockIdx).toEqual([1, 2, 3]);
    expect(block.rows.map((r) => r.cls)).toEqual(['del', 'add', 'add']);
    // numbering: del old=2, add new=2,3
    expect(block.rows[0]).toMatchObject({ o: 2, n: '', sign: '-' });
    expect(block.rows[1]).toMatchObject({ o: '', n: 2, sign: '+' });
    expect(block.rows[2]).toMatchObject({ o: '', n: 3, sign: '+' });
    expect(items[2].kind).toBe('ctx');
    expect(items[2].row).toMatchObject({ cls: 'ctx', o: 3, n: 4, code: 'const d = 4;' });
  });
});

describe('diffStat', () => {
  it('counts additions and deletions', () => {
    expect(diffStat(parseDiffFile(SAMPLE))).toEqual({ add: 2, del: 1 });
  });
  it('zero for empty', () => {
    expect(diffStat({ hunks: [] })).toEqual({ add: 0, del: 0 });
  });
});
