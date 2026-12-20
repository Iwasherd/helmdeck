import { describe, it, expect } from 'vitest';
import { buildCtxBreakdown, relativeTo } from './ctx-breakdown.js';

describe('relativeTo', () => {
  it('strips the project dir prefix', () => {
    expect(relativeTo('/home/p', '/home/p/src/a.js')).toBe('src/a.js');
  });
  it('returns the path unchanged when outside the project', () => {
    expect(relativeTo('/home/p', '/etc/hosts')).toBe('/etc/hosts');
  });
});

describe('buildCtxBreakdown', () => {
  it('computes section tokens and pct (~4 chars/token)', () => {
    const b = buildCtxBreakdown({
      memory: [{ chars: 4000, label: 'CLAUDE.md', scope: 'project', path: '/p/CLAUDE.md' }],
      fileSizes: [{ chars: 8000, path: '/p/src/a.js' }],
      used: 10000, win: 200000, model: 'sonnet',
    });
    expect(b.memTokens).toBe(1000);   // 4000/4
    expect(b.fileTokens).toBe(2000);  // 8000/4
    expect(b.pct).toBe(5);            // 10000/200000
    expect(b.model).toBe('sonnet');
  });

  it('rest = used minus decomposed sections, floored at 0', () => {
    const big = buildCtxBreakdown({
      memory: [{ chars: 4000 }], fileSizes: [{ chars: 8000 }], pinSizes: [{ chars: 2000 }], used: 10000,
    });
    expect(big.restTokens).toBe(10000 - 1000 - 2000 - 500); // 6500
    const tiny = buildCtxBreakdown({
      memory: [{ chars: 40000 }], used: 1000,
    });
    expect(tiny.restTokens).toBe(0); // never negative
  });

  it('marks whether total usage has been measured', () => {
    expect(buildCtxBreakdown({ used: 0 }).measured).toBe(false);
    expect(buildCtxBreakdown({ used: 1 }).measured).toBe(true);
  });

  it('pins rows split name/dir and align tokens to pinSizes by index', () => {
    const b = buildCtxBreakdown({
      pins: ['src/app.js', 'styles.css'],
      pinSizes: [{ chars: 4000 }, { chars: 800 }],
    });
    expect(b.pinTokens).toBe(1000 + 200);
    expect(b.pins[0]).toMatchObject({ name: 'app.js', dir: 'src/', rel: 'src/app.js', tokens: 1000 });
    expect(b.pins[1]).toMatchObject({ name: 'styles.css', dir: '', tokens: 200 });
  });

  it('files are relative to project dir and sorted by size desc', () => {
    const b = buildCtxBreakdown({
      projectDir: '/p',
      fileSizes: [{ chars: 400, path: '/p/small.js' }, { chars: 8000, path: '/p/lib/big.js' }],
    });
    expect(b.files.map((f) => f.name)).toEqual(['big.js', 'small.js']);
    expect(b.files[0]).toMatchObject({ rel: 'lib/big.js', dir: 'lib/', tokens: 2000 });
  });

  it('tolerates missing pinSizes entries', () => {
    const b = buildCtxBreakdown({ pins: ['a.js'], pinSizes: [] });
    expect(b.pins[0].tokens).toBe(0);
  });

  it('passes through tool/skill counts', () => {
    const b = buildCtxBreakdown({ toolCount: 12, skillCount: 3 });
    expect(b.toolCount).toBe(12);
    expect(b.skillCount).toBe(3);
  });
});
