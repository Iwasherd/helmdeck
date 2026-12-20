import { describe, expect, it } from 'vitest';
import { resolve } from 'node:path';
import { DebugManager } from './debug-manager.js';

const root = resolve('.');
const goSmoke = resolve(root, 'debug-fixtures/go-smoke');
const goHttpSmoke = resolve(root, 'debug-fixtures/go-http-smoke');
const nodeHttpSmoke = resolve(root, 'debug-fixtures/node-http-smoke');

function manager() {
  return new DebugManager({ emit: () => {} });
}

describe('DebugManager target discovery', () => {
  it('discovers a Go main target from go.mod fixtures', () => {
    const out = manager().discoverTargets({ id: 'go', dir: goSmoke });
    expect(out.targets).toContainEqual(expect.objectContaining({
      id: 'go:main.go',
      kind: 'go-main',
      runtime: 'go',
      file: resolve(goSmoke, 'main.go'),
    }));
  });

  it('discovers a Node package-script target from package.json fixtures', () => {
    const out = manager().discoverTargets({ id: 'node', dir: nodeHttpSmoke });
    expect(out.targets).toContainEqual(expect.objectContaining({
      id: 'pkg:dev',
      kind: 'package-script',
      runtime: 'node',
      serviceDir: nodeHttpSmoke,
      detail: 'node server.js',
    }));
  });
});

describe('DebugManager breakpoint handling', () => {
  it('accepts executable Go short declaration lines as breakpoints', () => {
    const dm = manager();
    const bp = dm.upsertProjectBreakpoint(
      { id: 'p', dir: root },
      resolve(goSmoke, 'main.go'),
      9,
    );
    expect(bp).toMatchObject({ file: resolve(goSmoke, 'main.go'), line: 9, pending: true });
  });

  it('exposes pending breakpoints in idle snapshots', () => {
    const dm = manager();
    const project = { id: 'p', dir: root };
    const bp = dm.upsertProjectBreakpoint(project, resolve(goSmoke, 'main.go'), 9);

    expect(dm.snapshot(project.id).breakpoints).toEqual([bp]);
  });

  it('scopes pending breakpoints to the launched target service/module', () => {
    const dm = manager();
    const project = { id: 'p', dir: root };
    dm.upsertProjectBreakpoint(project, resolve(goSmoke, 'main.go'), 10);
    dm.upsertProjectBreakpoint(project, resolve(goHttpSmoke, 'main.go'), 12);
    dm.upsertProjectBreakpoint(project, resolve(nodeHttpSmoke, 'server.js'), 4);

    const scoped = dm.breakpointsForTarget(project, {
      kind: 'package-script',
      runtime: 'node',
      serviceDir: nodeHttpSmoke,
      sourceDir: nodeHttpSmoke,
    });

    expect(scoped.map((bp) => bp.file)).toEqual([resolve(nodeHttpSmoke, 'server.js')]);
  });
});
