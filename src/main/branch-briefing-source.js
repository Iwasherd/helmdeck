import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { parsePatch } from './forge.js';
import { taskMetadataPathAllowed } from '../shared/task-metadata.js';

const exec = promisify(execFile);
const MAX_BUFFER = 32 * 1024 * 1024;
const bases = [
  ['refs/remotes/origin/main', 'origin/main'],
  ['refs/heads/main', 'main'],
  ['refs/remotes/origin/HEAD', 'origin/HEAD'],
  ['refs/remotes/origin/master', 'origin/master'],
  ['refs/heads/master', 'master'],
];

async function git(dir, args) {
  const { stdout } = await exec('git', ['-C', dir, ...args], { encoding: 'buffer', maxBuffer: MAX_BUFFER, timeout: 30_000 });
  return Buffer.from(stdout || []);
}

async function baseRef(dir) {
  for (const [ref, label] of bases) {
    try {
      const oid = (await git(dir, ['rev-parse', '--verify', `${ref}^{commit}`])).toString('utf8').trim();
      if (oid) return { oid, label };
    } catch { /* use the next local ref */ }
  }
  return { oid: (await git(dir, ['rev-parse', 'HEAD'])).toString('utf8').trim(), label: 'HEAD' };
}

function safePath(path) {
  return path && !path.startsWith('/') && !path.split('/').includes('..');
}

async function untrackedRows(dir, path) {
  const info = await lstat(join(dir, path));
  const marker = [{ t: 'hunk', at: '@@ -0,0 +1 @@', ctx: `untracked file, ${info.size} bytes, ${info.mtimeMs}` }];
  if (!info.isFile() || info.size > 120_000 || !taskMetadataPathAllowed(path)) return marker;
  const content = await readFile(join(dir, path));
  if (content.includes(0)) return marker;
  return [...marker, ...content.toString('utf8').split('\n').slice(0, 3000).map((line, index) => ({ t: 'add', n: index + 1, c: line }))];
}

export async function localBranchReviewSource(dir) {
  const branch = (await git(dir, ['symbolic-ref', '--quiet', '--short', 'HEAD']).catch(() => Buffer.from('HEAD'))).toString('utf8').trim();
  const base = await baseRef(dir);
  const head = (await git(dir, ['rev-parse', 'HEAD'])).toString('utf8').trim();
  const mergeBase = (await git(dir, ['merge-base', base.oid, 'HEAD'])).toString('utf8').trim();
  const behindBase = mergeBase === head && base.oid !== head;
  const compareRef = behindBase ? base.oid : mergeBase;
  const safeSourcePath = (path) => safePath(path) && taskMetadataPathAllowed(path);
  const tracked = (await git(dir, ['diff', '--no-renames', '--name-only', '-z', compareRef, '--'])).toString('utf8').split('\0').filter(safeSourcePath);
  const untracked = (await git(dir, ['ls-files', '--others', '--exclude-standard', '-z'])).toString('utf8').split('\0').filter(safeSourcePath);
  const untrackedSet = new Set(untracked);
  const paths = [...new Set([...tracked, ...untracked])].sort();
  const diffs = {};
  let cursor = 0;
  const worker = async () => {
    while (cursor < paths.length) {
      const path = paths[cursor++];
      if (untrackedSet.has(path)) {
        try { diffs[path] = await untrackedRows(dir, path); }
        catch { diffs[path] = []; }
      } else {
        const patch = (await git(dir, ['diff', '--no-renames', '--no-ext-diff', '--no-textconv', '--binary', '--unified=3', compareRef, '--', path])).toString('utf8');
        diffs[path] = parsePatch(patch);
        if (!diffs[path].length) diffs[path] = [{ t: 'hunk', at: '@@ binary @@', ctx: createHash('sha256').update(patch).digest('hex') }];
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, paths.length) }, worker));
  return {
    kind: 'forge-review',
    checkoutDir: dir,
    meta: {
      num: `local:${branch}`,
      rawTitle: `Local branch ${branch}`,
      body: behindBase
        ? `The branch is behind ${base.label}. This is a direct comparison against ${base.label}; differences may be changes added to ${base.label}, not work implemented on this branch. Includes tracked working-tree changes and untracked files.`
        : `Local comparison with ${base.label} from the merge base. Includes tracked working-tree changes and untracked files.`,
      branch,
      base: base.label,
    },
    files: paths.map((id) => ({ id })),
    diffs,
    repos: [],
  };
}
