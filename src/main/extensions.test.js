import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { extensionRoots, forwardToExtensions, loadExtensions } from './extensions.js';

function makeRoot(files) {
  const root = mkdtempSync(join(tmpdir(), 'ext-'));
  for (const [name, code] of Object.entries(files)) {
    mkdirSync(join(root, name));
    writeFileSync(join(root, name, 'index.js'), code);
  }
  return root;
}

describe('extensions', () => {
  it('reads the user data folder and the HELMDECK_EXTENSIONS folders', () => {
    expect(extensionRoots('/data', { HELMDECK_EXTENSIONS: `/a${delimiter}/b` })).toEqual(['/data/extensions', '/a', '/b']);
    expect(extensionRoots('/data', {})).toEqual(['/data/extensions']);
  });

  it('activates extensions with the host and skips broken ones', async () => {
    const root = makeRoot({ good: '', broken: '', empty: '' });
    const modules = {
      good: { activate: async (host) => { host.calls.push('good'); return { onAgentEvent: (id, e) => host.calls.push(`${id}:${e.type}`) }; } },
      broken: { activate: () => { throw new Error('boom'); } },
      empty: { x: 1 },
    };
    // Vitest cannot import files outside the project; Electron uses the real import().
    const importModule = async (url) => modules[url.split('/').at(-2)];
    const host = { calls: [] };
    const log = vi.fn();
    const loaded = await loadExtensions({ roots: [root, '/missing'], host, log, importModule });

    expect(loaded.map((ext) => ext.name)).toEqual(['good']);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('broken failed: boom'));
    expect(log).toHaveBeenCalledWith(expect.stringContaining('empty failed: no activate(host) export'));
    forwardToExtensions([...loaded, { onAgentEvent: () => { throw new Error('x'); } }], 'p1', { type: 'text' });
    expect(host.calls).toEqual(['good', 'p1:text']);
  });
});
