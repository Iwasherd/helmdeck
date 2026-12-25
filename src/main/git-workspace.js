import { execFile } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const MAX_BUFFER = 10_000_000;
const PARALLEL_REPOS = 12;

// A project folder is either a git checkout itself or a plain folder that holds checkouts one
// level down. In the second case every path stays relative to the project folder ("repo/src/a.js"),
// so callers use the same paths for the file tree, the diff and the revert.

export function parseGitStatus(text) {
  return String(text || '')
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const status = line.slice(0, 2).trim() || '??';
      const rawPath = line.slice(3);
      const rename = rawPath.match(/^(.*) -> (.*)$/);
      const clean = (value) => {
        const path = String(value || '');
        return path.startsWith('"') && path.endsWith('"') ? path.slice(1, -1) : path;
      };
      const path = clean(rename ? rename[2] : rawPath);
      const oldPath = clean(rename ? rename[1] : '');
      return oldPath ? { status, path, oldPath } : { status, path };
    });
}

async function git(cwd, args) {
  return (await exec('git', args, { cwd, maxBuffer: MAX_BUFFER })).stdout;
}

export function nestedRepos(dir) {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && existsSync(join(dir, entry.name, '.git')))
      .map((entry) => entry.name)
      .sort();
  } catch {
    return [];
  }
}

async function isCheckout(dir) {
  return git(dir, ['rev-parse', '--is-inside-work-tree']).then((out) => out.trim() === 'true', () => false);
}

async function repoChanges(dir, repo) {
  const cwd = join(dir, repo);
  const changes = parseGitStatus(await git(cwd, ['status', '--porcelain']));
  if (!changes.length) return [];
  const branch = await git(cwd, ['branch', '--show-current']).then((out) => out.trim(), () => '');
  return changes.map((change) => ({
    ...change,
    path: `${repo}/${change.path}`,
    ...(change.oldPath ? { oldPath: `${repo}/${change.oldPath}` } : {}),
    repo,
    branch: branch || '(detached)',
  }));
}

// null: no git here and none one level down.
export async function workspaceChanges(rootPath) {
  const dir = resolve(rootPath);
  if (await isCheckout(dir)) return parseGitStatus(await git(dir, ['status', '--porcelain']));
  const repos = nestedRepos(dir);
  if (!repos.length) return null;
  const rows = new Array(repos.length);
  let next = 0;
  await Promise.all(Array.from({ length: PARALLEL_REPOS }, async () => {
    while (next < repos.length) {
      const index = next;
      next += 1;
      // One broken checkout must not hide the changes of the others.
      rows[index] = await repoChanges(dir, repos[index]).catch(() => []);
    }
  }));
  return rows.flat();
}

// Groups project-relative paths by the checkout that owns them. prefix is "" for a project that is
// a checkout itself, or "repo/" for a nested one; files are relative to cwd.
export async function groupByCheckout(rootPath, paths) {
  const dir = resolve(rootPath);
  if (await isCheckout(dir)) return [{ cwd: dir, prefix: '', files: [...paths] }];
  const groups = new Map();
  for (const path of paths) {
    const slash = path.indexOf('/');
    const repo = slash > 0 ? path.slice(0, slash) : '';
    if (!repo || repo === '..' || !existsSync(join(dir, repo, '.git'))) throw new Error(`No git repository for ${path}`);
    if (!groups.has(repo)) groups.set(repo, { cwd: join(dir, repo), prefix: `${repo}/`, files: [] });
    groups.get(repo).files.push(path.slice(slash + 1));
  }
  return [...groups.values()];
}

// Unified diff of one file against HEAD, with project-relative paths in the headers.
export async function workspaceFileDiff(rootPath, path, { status = '', oldPath = '' } = {}) {
  const run = (cwd, args) => git(cwd, args)
    // git diff --no-index exits with code 1 when the files differ
    .catch((error) => (typeof error?.stdout === 'string' ? error.stdout : ''));
  let group;
  try {
    [group] = await groupByCheckout(rootPath, [oldPath, path].filter(Boolean));
  } catch {
    return '';
  }
  const { cwd, prefix, files } = group;
  const prefixes = prefix ? [`--src-prefix=a/${prefix}`, `--dst-prefix=b/${prefix}`] : [];
  let diff = await run(cwd, ['diff', 'HEAD', ...prefixes, '--find-renames', '--find-copies', '--', ...files]);
  if (!diff.trim() && (status === '??' || String(status).startsWith('U'))) {
    diff = await run(cwd, ['diff', '--no-index', ...prefixes, '--', '/dev/null', files.at(-1)]);
  }
  return diff;
}
