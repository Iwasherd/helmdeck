import { execFile } from 'node:child_process';
import {
  appendFileSync,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  realpathSync,
  readFileSync,
  readSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);

export const REMOTE_MAX_FILE_BYTES = 8 * 1024 * 1024;
// One part of a file download. Small parts keep relay heartbeats and chat events moving on slow links.
export const REMOTE_FILE_CHUNK_BYTES = 1024 * 1024;
const REMOTE_FILE_SEARCH_ENTRIES = 50_000;
export const REMOTE_MAX_ATTACHMENTS = 6;
export const REMOTE_PROJECTS_ROOT = join(homedir(), 'Projects');

const REMOTE_PREVIEW_MEDIA_TYPES = new Map([
  ['.bmp', 'image/bmp'],
  ['.gif', 'image/gif'],
  ['.jpeg', 'image/jpeg'],
  ['.jpg', 'image/jpeg'],
  ['.png', 'image/png'],
  ['.webp', 'image/webp'],
  ['.pdf', 'application/pdf'],
  ['.mp4', 'video/mp4'],
  ['.m4v', 'video/x-m4v'],
  ['.mov', 'video/quicktime'],
]);
const REMOTE_HTML_EXTENSIONS = new Set(['.html', '.htm']);

function remoteProjectSlug(value) {
  const slug = String(value || '')
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}._-]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  if (!slug || slug === '.' || slug === '..') throw new Error('Project name is invalid');
  return slug;
}

function expandHomePath(value) {
  const text = String(value || '').trim();
  if (text === '~') return homedir();
  if (text.startsWith(`~${sep}`)) return join(homedir(), text.slice(2));
  return text;
}

export function remoteExistingProjectDirectory(path) {
  const dir = resolve(expandHomePath(path));
  try {
    if (!path || !statSync(dir).isDirectory()) throw new Error('Project directory does not exist');
  } catch {
    throw new Error('Project directory does not exist');
  }
  return dir;
}

export function remoteListDirectories(path = '', homeRoot = homedir()) {
  const root = realpathSync(resolve(homeRoot));
  const requested = path ? expandHomePath(path) : root;
  let directory;
  try {
    directory = realpathSync(resolve(requested));
    if (directory !== root && !directory.startsWith(`${root}${sep}`)) {
      throw new Error('Directory is outside the home folder');
    }
    if (!statSync(directory).isDirectory()) throw new Error('Directory does not exist');
  } catch (error) {
    if (error?.message === 'Directory is outside the home folder') throw error;
    throw new Error('Directory does not exist or cannot be opened');
  }
  const entries = readdirSync(directory, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => ({ name: entry.name, path: join(directory, entry.name) }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }));
  return {
    homePath: root,
    path: directory,
    parentPath: directory === root ? null : dirname(directory),
    entries,
  };
}

export async function remoteCreateProjectDirectory({
  name,
  initGit = true,
} = {}, projectsRoot = REMOTE_PROJECTS_ROOT) {
  const cleanName = String(name || '').trim();
  if (!cleanName) throw new Error('Project name is required');
  const root = resolve(projectsRoot);
  const dir = resolve(root, remoteProjectSlug(cleanName));
  if (dir !== root && !dir.startsWith(`${root}${sep}`)) throw new Error('Project path escapes its parent directory');
  try {
    statSync(dir);
    throw new Error('Project directory already exists');
  } catch (error) {
    if (error?.message === 'Project directory already exists') throw error;
  }
  mkdirSync(dir, { recursive: true });
  if (initGit) await exec('git', ['init', '-b', 'main'], { cwd: dir, maxBuffer: 10_000_000 });
  return { name: cleanName, dir, initGit: !!initGit };
}

async function mainCheckout(dir) {
  try {
    const { stdout } = await exec('git', ['-C', dir, 'rev-parse', '--path-format=absolute', '--git-common-dir'], { maxBuffer: 10_000_000 });
    const common = stdout.trim();
    return common ? dirname(common) : null;
  } catch {
    return null;
  }
}

export async function remoteWorktreeOptions(sourceDir, configuredDir = '') {
  const mainDir = await mainCheckout(sourceDir);
  if (!mainDir) throw new Error('Selected project is not a Git repository');
  let currentBranch = '';
  let branches = [];
  try {
    currentBranch = (await exec('git', ['-C', sourceDir, 'rev-parse', '--abbrev-ref', 'HEAD'])).stdout.trim();
  } catch { /* detached or unborn HEAD */ }
  try {
    branches = (await exec('git', ['-C', sourceDir, 'branch', '--format=%(refname:short)'], { maxBuffer: 10_000_000 }))
      .stdout.split('\n').map((value) => value.trim()).filter(Boolean);
  } catch { /* empty repository */ }
  return {
    mainDir,
    currentBranch,
    branches,
    worktreesDir: configuredDir || join(dirname(mainDir), `${basename(mainDir)}-worktrees`),
  };
}

export async function remoteCreateGitWorktree({ sourceDir, baseDir, branch, base = '' } = {}) {
  const cleanBranch = String(branch || '').trim();
  if (!cleanBranch) throw new Error('Branch name is required');
  await exec('git', ['check-ref-format', '--branch', cleanBranch], { maxBuffer: 10_000_000 });
  const options = await remoteWorktreeOptions(sourceDir, baseDir);
  const root = resolve(expandHomePath(baseDir || options.worktreesDir));
  mkdirSync(root, { recursive: true });
  const folder = cleanBranch.replace(/[/\\]/g, '-');
  const path = resolve(root, folder);
  if (path !== root && !path.startsWith(`${root}${sep}`)) throw new Error('Worktree path escapes its base directory');
  const addArgs = ['-C', sourceDir, 'worktree', 'add', '-b', cleanBranch, path];
  if (base) addArgs.push(String(base));
  try {
    await exec('git', addArgs, { maxBuffer: 10_000_000 });
  } catch (error) {
    const message = String(error?.stderr || error?.message || '').trim();
    if (!/already exists/i.test(message)) throw new Error(message || 'Could not create worktree');
    try {
      await exec('git', ['-C', sourceDir, 'worktree', 'add', path, cleanBranch], { maxBuffer: 10_000_000 });
    } catch (existingError) {
      throw new Error(String(existingError?.stderr || existingError?.message || '').trim());
    }
  }
  return { path, branch: cleanBranch, base: String(base || ''), worktreesDir: root };
}

export function remoteWorktreeProvisionPrompt(project, rules = {}, worktree, parent = null) {
  const lines = [
    `This is a fresh git worktree at: ${project.dir}`,
    'Set up the local environment needed to run and test this branch in isolation.',
    '',
    parent?.dir
      ? `First, copy every .env* file from the parent checkout at ${parent.dir} into this worktree, preserving relative paths and filenames. Do not commit env files or secrets.`
      : 'First, make sure every needed .env* file is present. Do not commit env files or secrets.',
    '',
  ];
  if (rules.config) {
    lines.push('Follow .deck/worktree.json:', '```json', JSON.stringify(rules.config, null, 2), '```', `Substitute \${DECK_WT} with "${worktree.composeProject}" and run its setup command.`);
  } else {
    lines.push('Read AGENTS.md and README.md for worktree or local setup instructions. If none exist, perform the minimal baseline setup needed for development and tests.');
  }
  lines.push(
    '',
    'Isolation requirements:',
    '- Pick free TCP ports for every service; do not reuse defaults.',
    `- Tag docker resources with: ${worktree.label}`,
    `- Use docker compose project: ${worktree.composeProject}`,
    `- Write runtime state outside the repo to: ${worktree.statePath}`,
    '  shape: { "ports": { "<service>": <port> }, "teardown": "<command>", "services": ["<name>"] }',
    '',
    'Finally, verify the environment and report what is running and on which ports.',
  );
  return lines.join('\n');
}

export function remotePathInProject(rootPath, relativePath = '') {
  const root = resolve(String(rootPath || ''));
  const target = resolve(root, String(relativePath || ''));
  if (target !== root && !target.startsWith(`${root}${sep}`)) {
    throw new Error('Path escapes project root');
  }
  return target;
}

function projectRelative(rootPath, absolutePath) {
  return relative(resolve(rootPath), absolutePath).split(sep).join('/');
}

function isExcluded(path, excludes = []) {
  return excludes.some((entry) => path === entry || path.startsWith(`${entry}/`));
}

export function remoteListDirectory(rootPath, relativePath = '', excludes = []) {
  const target = remotePathInProject(rootPath, relativePath);
  return readdirSync(target, { withFileTypes: true })
    .map((entry) => {
      const absolutePath = join(target, entry.name);
      const path = projectRelative(rootPath, absolutePath);
      if (path === '.git' || path.startsWith('.git/') || isExcluded(path, excludes)) return null;
      let stat = null;
      try { stat = statSync(absolutePath); } catch { /* metadata stays optional */ }
      return {
        name: entry.name,
        path,
        isDir: entry.isDirectory(),
        isSymlink: entry.isSymbolicLink(),
        size: stat?.size || 0,
        mtimeMs: stat?.mtimeMs || 0,
      };
    })
    .filter(Boolean)
    .sort((a, b) => (Number(b.isDir) - Number(a.isDir)) || a.name.localeCompare(b.name));
}

// Agents often link a file by name only. If the exact path does not exist, use the single project
// file whose path ends with it.
function findProjectFile(root, relativePath, excludes) {
  const wanted = relativePath.split(sep).join('/');
  const queue = [root];
  const matches = [];
  let visited = 0;
  while (queue.length && matches.length < 2 && visited < REMOTE_FILE_SEARCH_ENTRIES) {
    const dir = queue.shift();
    let entries = [];
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    visited += entries.length;
    for (const entry of entries) {
      const absolute = join(dir, entry.name);
      const path = projectRelative(root, absolute);
      if (entry.isDirectory()) {
        if (entry.name !== '.git' && entry.name !== 'node_modules' && !isExcluded(path, excludes)) queue.push(absolute);
      } else if (entry.isFile() && path.endsWith(`/${wanted}`)) matches.push(absolute);
    }
  }
  if (matches.length > 1) throw new Error(`Several project files match ${wanted}. Open the right one from Files.`);
  if (!matches.length) throw new Error(`File not found in the project: ${wanted}`);
  return matches[0];
}

function remoteFileInProject(rootPath, relativePath, excludes = []) {
  const target = remotePathInProject(rootPath, relativePath);
  const root = realpathSync(resolve(rootPath));
  const actual = existsSync(target)
    ? realpathSync(target)
    : findProjectFile(root, projectRelative(rootPath, target), excludes);
  if (actual !== root && !actual.startsWith(`${root}${sep}`)) {
    throw new Error('Path escapes project root');
  }
  const stat = statSync(actual);
  if (stat.isDirectory()) throw new Error('Path is a directory');
  return { actual, root, stat };
}

function readFilePart(path, offset, length) {
  const buffer = Buffer.alloc(length);
  const fd = openSync(path, 'r');
  try {
    return buffer.subarray(0, readSync(fd, buffer, 0, length, offset));
  } finally { closeSync(fd); }
}

// Returns one part of a file. The phone joins the parts on disk, so the file size has no limit.
export function remoteReadFileChunk(rootPath, relativePath, offset = 0, excludes = []) {
  const { actual, root, stat } = remoteFileInProject(rootPath, relativePath, excludes);
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > stat.size) throw new Error('Invalid file offset');
  const data = readFilePart(actual, offset, Math.min(REMOTE_FILE_CHUNK_BYTES, stat.size - offset));
  return { path: projectRelative(root, actual), size: stat.size, mtimeMs: stat.mtimeMs, data: data.toString('base64') };
}

export function remoteReadFile(rootPath, relativePath, excludes = []) {
  const { actual, stat } = remoteFileInProject(rootPath, relativePath, excludes);
  const extension = extname(actual).toLowerCase();
  const mediaType = REMOTE_PREVIEW_MEDIA_TYPES.get(extension);
  if (stat.size > REMOTE_MAX_FILE_BYTES) {
    if (!mediaType && readFilePart(actual, 0, 8192).includes(0)) return { binary: true, size: stat.size };
    return { tooLarge: true, size: stat.size };
  }
  const data = readFileSync(actual);
  if (mediaType) {
    return {
      contentBase64: data.toString('base64'),
      mediaType,
      size: stat.size,
    };
  }
  if (data.includes(0)) return { binary: true, size: stat.size };
  // HTML stays text (older phone apps show the source); newer apps render it as a page.
  if (REMOTE_HTML_EXTENSIONS.has(extension)) return { content: data.toString('utf8'), mediaType: 'text/html', size: stat.size };
  return { content: data.toString('utf8'), size: stat.size };
}

export function parseRemoteGitStatus(text) {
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

export async function remoteGitStatus(rootPath) {
  try {
    const result = await exec('git', ['status', '--porcelain'], {
      cwd: resolve(rootPath),
      maxBuffer: 10_000_000,
    });
    return { isRepo: true, changes: parseRemoteGitStatus(result.stdout) };
  } catch {
    return { isRepo: false, changes: [] };
  }
}

async function gitDiff(rootPath, args) {
  try {
    return (await exec('git', args, { cwd: resolve(rootPath), maxBuffer: 10_000_000 })).stdout;
  } catch (error) {
    return typeof error?.stdout === 'string' ? error.stdout : '';
  }
}

export async function remoteGitDiff(rootPath, relativePath, { status = '', oldPath = '' } = {}) {
  const path = projectRelative(rootPath, remotePathInProject(rootPath, relativePath));
  const old = oldPath
    ? projectRelative(rootPath, remotePathInProject(rootPath, oldPath))
    : '';
  const paths = [old, path].filter(Boolean);
  let diff = await gitDiff(rootPath, ['diff', 'HEAD', '--find-renames', '--find-copies', '--', ...paths]);
  if (!diff.trim() && (status === '??' || status.startsWith('U'))) {
    diff = await gitDiff(rootPath, ['diff', '--no-index', '--', '/dev/null', path]);
  }
  return { path, oldPath: old || null, status, diff };
}

function safeAttachmentName(value, index) {
  const source = basename(String(value || '')).replace(/[^\p{L}\p{N}._-]+/gu, '-');
  return source.slice(0, 120) || `attachment-${index + 1}`;
}

function safeMessageId(value) {
  return String(value || '').replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 80) || `remote-${Date.now()}`;
}

function remoteUploadPath(rootPath, clientMessageId, name) {
  const relativePath = join('.deck', 'remote-uploads', safeMessageId(clientMessageId), name).split(sep).join('/');
  return { relativePath, absolutePath: remotePathInProject(rootPath, relativePath) };
}

// Appends one part of a large attachment and returns how many bytes are stored. The phone continues
// from that number, so an empty part resumes an upload and a repeated part is not stored twice.
export function remoteStoreUploadChunk(rootPath, { clientMessageId, name, offset, data = '' } = {}) {
  if (!clientMessageId) throw new Error('Upload has no message id');
  const { absolutePath } = remoteUploadPath(rootPath, clientMessageId, safeAttachmentName(name, 0));
  const stored = existsSync(absolutePath) ? statSync(absolutePath).size : 0;
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > stored) throw new Error('Invalid upload offset');
  if (offset < stored || !data) return { received: stored };
  const bytes = Buffer.from(String(data), 'base64');
  mkdirSync(dirname(absolutePath), { recursive: true });
  appendFileSync(absolutePath, bytes);
  return { received: stored + bytes.length };
}

export function prepareRemoteAttachments(rootPath, attachments = [], clientMessageId = '') {
  const rows = Array.isArray(attachments) ? attachments.slice(0, REMOTE_MAX_ATTACHMENTS) : [];
  const imageBlocks = [];
  const storedFiles = [];
  let totalBytes = 0;

  rows.forEach((attachment, index) => {
    if (attachment?.uploaded) {
      const name = safeAttachmentName(attachment.name, index);
      const { relativePath, absolutePath } = remoteUploadPath(rootPath, clientMessageId, name);
      const size = existsSync(absolutePath) ? statSync(absolutePath).size : 0;
      if (!size || size !== attachment.size) throw new Error(`Attachment ${name} did not finish uploading`);
      totalBytes += size;
      storedFiles.push({ name, path: relativePath, mediaType: String(attachment.mediaType || 'application/octet-stream'), size });
      return;
    }
    if (!attachment?.data) return;
    const data = Buffer.from(String(attachment.data), 'base64');
    if (!data.length) return;
    totalBytes += data.length;

    const mediaType = String(attachment.mediaType || 'application/octet-stream');
    const name = safeAttachmentName(attachment.name, index);
    if (mediaType.startsWith('image/')) {
      imageBlocks.push({
        type: 'image',
        source: { type: 'base64', media_type: mediaType, data: String(attachment.data) },
      });
      return;
    }

    const { relativePath, absolutePath } = remoteUploadPath(rootPath, clientMessageId, name);
    mkdirSync(dirname(absolutePath), { recursive: true });
    writeFileSync(absolutePath, data);
    storedFiles.push({ name, path: relativePath, mediaType, size: data.length });
  });

  return { imageBlocks, storedFiles, totalBytes };
}

export function appendStoredFilesToPrompt(text, storedFiles = []) {
  const body = String(text || '').trim();
  if (!storedFiles.length) return body;
  const section = [
    'Attached files are available in the workspace:',
    ...storedFiles.map((file) => `- ${file.path} (${file.mediaType}, ${file.size} bytes)`),
  ].join('\n');
  return [body, section].filter(Boolean).join('\n\n');
}

export function reduceRemoteAgentState(previous = {}, event = {}) {
  const next = {
    connected: previous.connected === true,
    busy: previous.busy === true,
    status: previous.status || 'idle',
    updatedAt: Date.now(),
  };
  const type = String(event?.type || '');
  if (type === 'deck:closed') return { ...next, connected: false, busy: false, status: 'disconnected' };
  if (type === 'deck:error') return { ...next, busy: false, status: 'error' };
  if (type === 'result') return { ...next, connected: true, busy: false, status: event.subtype === 'interrupted' ? 'interrupted' : 'idle' };
  if (type === 'system' && event.subtype === 'init') return { ...next, connected: true, status: next.busy ? next.status : 'idle' };
  if (type === 'assistant' || type === 'stream_event') return { ...next, connected: true, busy: true, status: 'responding' };
  if (type === 'deck:remote-user') return { ...next, connected: true, busy: true, status: 'queued' };
  return next;
}
