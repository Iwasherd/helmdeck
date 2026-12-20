// Optional local extensions. Each extension is a folder with an index.js that exports
// activate(host); it lives outside the repository (by default in <userData>/extensions, or in
// folders listed in HELMDECK_EXTENSIONS, separated by the path delimiter). Use it for private
// features that must not ship in the public code. A broken extension is logged and skipped.
import { existsSync, readdirSync, statSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { pathToFileURL } from 'node:url';

export function extensionRoots(userDataDir, env = process.env) {
  const extra = String(env.HELMDECK_EXTENSIONS || '').split(delimiter).filter(Boolean);
  return [join(userDataDir, 'extensions'), ...extra];
}

function extensionEntries(root) {
  if (!existsSync(root)) return [];
  return readdirSync(root).sort()
    .map((name) => ({ name, entry: join(root, name, 'index.js') }))
    .filter(({ entry }) => existsSync(entry) && statSync(entry).isFile());
}

// Load and activate every extension. Returns the activated extensions: { name, onAgentEvent? }.
export async function loadExtensions({ roots, host, log = console.log, importModule = (url) => import(url) }) {
  const loaded = [];
  const seen = new Set();
  for (const root of roots) {
    for (const { name, entry } of extensionEntries(root)) {
      if (seen.has(name)) continue;
      seen.add(name);
      try {
        const mod = await importModule(pathToFileURL(entry).href);
        if (typeof mod.activate !== 'function') throw new Error('no activate(host) export');
        const api = (await mod.activate(host)) || {};
        loaded.push({ name, ...api });
        log(`[extensions] loaded ${name}`);
      } catch (err) {
        log(`[extensions] ${name} failed: ${err?.message || err}`);
      }
    }
  }
  return loaded;
}

// Pass an agent event to every extension that listens; one failing extension does not stop the rest.
export function forwardToExtensions(extensions, projectId, event) {
  for (const ext of extensions) {
    try { ext.onAgentEvent?.(projectId, event); } catch { /* an extension bug must not break the session */ }
  }
}
