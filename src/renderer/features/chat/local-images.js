// Local images in chat markdown: ![alt](output/chart.png) or ![alt](/abs/path/shot.png).
// The renderer page runs on app://local, so such a src would resolve inside the bundled
// renderer and break. The loader reads the file through the same fs:readFile IPC the file
// viewer uses and returns a data: URL (the page CSP already allows img-src data:).
// Rule: only files whose extension is an image type are read; every other path, and every
// URL with a scheme (http, https, data, blob, app, ...), is left alone.
import { fileTypeForPath } from '../../../shared/file-types.js';

const URL_SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const WINDOWS_ABSOLUTE = /^[A-Za-z]:[\\/]/;

// True when an <img src> points at the local file system (absolute, relative, or file://).
export function isLocalImageSrc(src) {
  const value = String(src || '').trim();
  if (!value || value.startsWith('#') || value.startsWith('//')) return false;
  if (/^file:\/\//i.test(value) || WINDOWS_ABSOLUTE.test(value)) return true;
  return !URL_SCHEME.test(value);
}

function normalizePosix(path) {
  const out = [];
  for (const part of path.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  return `/${out.join('/')}`;
}

function decode(value) {
  try { return decodeURIComponent(value); } catch { return value; }
}

// Absolute file path for a local href/src (absolute, project-relative, or file://), or null
// for URLs with a scheme, in-page anchors, and relative paths without a project.
export function localFilePath(src, projectDir = '') {
  if (!isLocalImageSrc(src)) return null;
  let path = String(src).trim();
  if (/^file:\/\//i.test(path)) {
    try { path = decode(new URL(path).pathname); } catch { return null; }
    if (/^\/[A-Za-z]:\//.test(path)) path = path.slice(1);
  } else {
    path = decode(path.replace(/[?#].*$/, ''));
  }
  if (!path) return null;
  if (!WINDOWS_ABSOLUTE.test(path)) {
    if (!path.startsWith('/')) {
      if (!projectDir) return null;
      path = `${String(projectDir).replace(/\/+$/, '')}/${path}`;
    }
    path = normalizePosix(path);
  }
  return path;
}

// Absolute file path for a local image src, or null when the src is not a local image.
export function localImagePath(src, projectDir = '') {
  const path = localFilePath(src, projectDir);
  return path && fileTypeForPath(path).kind === 'image' ? path : null;
}

// Returns async (src) => data URL | null. Streaming re-renders the same message many times,
// so results are reused for a short time instead of reading the file on every token.
export function createLocalImageLoader({ readFile, projectDir = () => '', ttlMs = 10_000, maxEntries = 16, now = () => Date.now() }) {
  const cache = new Map(); // path -> { at, promise }
  const load = async (path) => {
    const res = await readFile(path);
    if (!res || res.kind !== 'image' || !res.data) return null;
    return `data:${res.mimeType};base64,${res.data}`;
  };
  return (src) => {
    const path = localImagePath(src, projectDir());
    if (!path) return Promise.resolve(null);
    const hit = cache.get(path);
    if (hit && now() - hit.at < ttlMs) return hit.promise;
    const promise = load(path).catch(() => null);
    cache.delete(path);
    cache.set(path, { at: now(), promise });
    while (cache.size > maxEntries) cache.delete(cache.keys().next().value);
    return promise;
  };
}
