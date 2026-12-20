// Review mode sample data (placeholder until the forge backend feeds real PR/MR threads).
// Shapes mirror what forge.js will return: files, per-file diff lines, and threads anchored to a line.

export const REVIEW = {
  title: 'air-2543 · import unstyled',
  branch: 'air-2543-import-unstyled',
  base: 'main',
  files: 4,
  commits: 8,
  add: 96,
  del: 43,
};

export const RV_FILES = [
  { id: 'f1', st: 'm', dir: 'src/renderer/', name: 'import.js', stat: '+38 −12' },
  { id: 'f2', st: 'a', dir: 'features/import/', name: 'unstyled.svelte.js', stat: '+34' },
  { id: 'f3', st: 'm', dir: 'shared/ui/', name: 'ImportPreview.svelte', stat: '+18 −9' },
  { id: 'f4', st: 'd', dir: 'src/renderer/', name: 'styles.css', stat: '−42' },
];

export const RV_DIFFS = {
  f1: [
    { t: 'hunk', at: '@@ -174,8 +174,14 @@', ctx: 'async function applyImportedStyles(doc) {' },
    { t: 'ctx', n: 175, c: '  const styles = await readStyles(doc);' },
    { t: 'del', n: 176, c: '  if (!styles) return applyDefault(doc);' },
    { t: 'add', n: 176, c: '  if (!styles) {' },
    { t: 'add', n: 177, c: "    logger.warn('import: styles missing', doc.id);" },
    { t: 'add', n: 178, c: '    return applyDefault(doc);   // unstyled mode' },
    { t: 'add', n: 179, c: '  }' },
    { t: 'ctx', n: 180, c: '  const sheet = compile(styles);' },
    { t: 'ctx', n: 181, c: '  doc.adopt(sheet);' },
    { t: 'hunk', at: '@@ -198,6 +204,9 @@', ctx: 'function collectImports(src) {' },
    { t: 'ctx', n: 204, c: '  const out = [];' },
    { t: 'add', n: 205, c: '  const re = /@import\\s+url\\(([^)]+)\\)/g;' },
    { t: 'add', n: 206, c: '  for (const m of src.matchAll(re)) out.push(m[1]);' },
    { t: 'ctx', n: 207, c: '  return dedupe(out);' },
  ],
  f2: [
    { t: 'hunk', at: '@@ -0,0 +1,34 @@', ctx: 'new file' },
    { t: 'add', n: 1, c: 'export function createUnstyledStore() {' },
    { t: 'add', n: 2, c: '  let enabled = $state(false);' },
    { t: 'add', n: 3, c: '  let reason = $state(null);' },
    { t: 'add', n: 4, c: '' },
    { t: 'add', n: 5, c: '  function enable(why) {' },
    { t: 'add', n: 6, c: '    enabled = true;' },
    { t: 'add', n: 7, c: '    reason = why;' },
    { t: 'add', n: 8, c: '  }' },
    { t: 'add', n: 9, c: '' },
    { t: 'add', n: 10, c: '  function reset() { enabled = false; reason = null; }' },
    { t: 'add', n: 11, c: '  return { enabled, reason, enable, reset };' },
    { t: 'add', n: 12, c: '}' },
  ],
  f3: [
    { t: 'hunk', at: '@@ -4,7 +4,8 @@', ctx: '<script>' },
    { t: 'ctx', n: 4, c: "  import { unstyledStore } from '../../features/import/unstyled.svelte.js';" },
    { t: 'del', n: 5, c: '  let { doc } = $props();' },
    { t: 'add', n: 5, c: '  let { doc, unstyled = unstyledStore } = $props();' },
    { t: 'ctx', n: 6, c: '</script>' },
    { t: 'hunk', at: '@@ -18,4 +21,7 @@', ctx: '<footer class="preview-meta">' },
    { t: 'ctx', n: 21, c: '  <span class="size">{doc.size}</span>' },
    { t: 'add', n: 22, c: '  {#if unstyled.enabled}' },
    { t: 'add', n: 23, c: '    <span class="badge warn">unstyled · {unstyled.reason}</span>' },
    { t: 'add', n: 24, c: '  {/if}' },
  ],
  f4: [
    { t: 'hunk', at: '@@ -1834,42 +1833,0 @@', ctx: 'legacy .import-fallback-* removed' },
    { t: 'del', n: 1834, c: '.import-fallback, .import-fallback--quiet {' },
    { t: 'del', n: 1835, c: '  background: var(--legacy-bg);' },
    { t: 'del', n: 1836, c: '  border: 1px dashed var(--line);' },
    { t: 'del', n: 1837, c: '}' },
    { t: 'del', n: 1838, c: '.import-fallback .hint { display: none; }' },
  ],
};

export const THREADS = [
  {
    id: 'th1', file: 'f1', line: 178, status: 'open', agent: null,
    comments: [
      { who: 'rev', init: 'MK', hue: 250, name: 'Maria K.', time: '2h ago',
        text: 'Logging is good, but the user still never learns the document opened without styles. We need a "styles not found" toast with a "retry import" button.' },
    ],
  },
  {
    id: 'th2', file: 'f1', line: 205, status: 'open', agent: null,
    comments: [
      { who: 'rev', init: 'AK', hue: 60, name: 'antonk', time: '1h ago',
        text: 'This regex misses @import without url() and with quotes: @import "a.css". Maybe move parsing into parseImports() with a real tokenizer?' },
    ],
  },
  {
    id: 'th3', file: 'f2', line: 3, status: 'resolved', agent: null,
    comments: [
      { who: 'rev', init: 'MK', hue: 250, name: 'Maria K.', time: 'yesterday',
        text: 'reason is never read — dead field?' },
      { who: 'you', init: 'Y', name: 'You', time: 'yesterday',
        text: 'It is read in ImportPreview — the unstyled badge caption (further down in this review).' },
    ],
  },
  {
    id: 'th4', file: 'f3', line: 23, status: 'open', agent: null,
    comments: [
      { who: 'rev', init: 'AK', hue: 60, name: 'antonk', time: '40m ago',
        text: 'Badge has no title: on hover it is unclear why the document is unstyled. Add a tooltip with reason and an aria-label.' },
    ],
  },
  {
    id: 'th5', file: 'f4', line: 1836, side: 'del', status: 'outdated', agent: null,
    comments: [
      { who: 'rev', init: 'MK', hue: 250, name: 'Maria K.', time: '2d ago',
        text: 'These classes are still used in print.css — double-check before deleting.' },
      { who: 'you', init: 'Y', name: 'You', time: '2d ago',
        text: 'Checked: no references in print.css since v0.9.' },
    ],
  },
];
