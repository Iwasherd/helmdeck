import { afterEach, describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { localBranchReviewSource } from './branch-briefing-source.js';
import { semanticForgeReviewSnapshot } from './semantic-diff-review.js';

const exec = promisify(execFile);
let dir;
afterEach(async () => { if (dir) await rm(dir, { recursive: true, force: true }); dir = null; });

describe('local branch briefing source', () => {
  it('includes branch commits, dirty tracked files, and untracked files without fetching', async () => {
    dir = await mkdtemp(join(tmpdir(), 'deck-branch-briefing-'));
    const git = (...args) => exec('git', ['-C', dir, ...args]);
    await git('init', '-b', 'main');
    await git('config', 'user.email', 'test@example.com');
    await git('config', 'user.name', 'Test');
    await writeFile(join(dir, 'order.ts'), 'export const tries = 1;\n');
    await git('add', '.');
    await git('commit', '-m', 'base');
    await git('checkout', '-b', 'feature');
    await writeFile(join(dir, 'order.ts'), 'export const tries = 2;\n');
    await git('add', '.');
    await git('commit', '-m', 'retry orders');
    await writeFile(join(dir, 'order.ts'), 'export const tries = 3;\n');
    await writeFile(join(dir, 'order.spec.ts'), 'expect(tries).toBe(3);\n');
    await writeFile(join(dir, '.env.local'), 'TOKEN=should-not-appear\n');

    const source = await localBranchReviewSource(dir);
    expect(source.meta).toMatchObject({ branch: 'feature', base: 'main' });
    expect(source.files.map((file) => file.id)).toEqual(['order.spec.ts', 'order.ts']);
    expect(JSON.stringify(source)).not.toContain('should-not-appear');
    expect(source.diffs['order.ts'].some((row) => row.t === 'add' && row.c.includes('tries = 3'))).toBe(true);
    expect(source.diffs['order.spec.ts'].some((row) => row.t === 'add' && row.c.includes('toBe(3)'))).toBe(true);
    const before = semanticForgeReviewSnapshot(source).fingerprint;
    await writeFile(join(dir, 'order.spec.ts'), 'expect(tries).toBe(4);\n');
    expect(semanticForgeReviewSnapshot(await localBranchReviewSource(dir)).fingerprint).not.toBe(before);
  });

  it('compares directly with main when the selected branch is behind it', async () => {
    dir = await mkdtemp(join(tmpdir(), 'deck-branch-briefing-'));
    const git = (...args) => exec('git', ['-C', dir, ...args]);
    await git('init', '-b', 'main');
    await git('config', 'user.email', 'test@example.com');
    await git('config', 'user.name', 'Test');
    await writeFile(join(dir, 'order.ts'), 'export const tries = 1;\n');
    await git('add', '.');
    await git('commit', '-m', 'base');
    await git('checkout', '-b', 'feature');
    await git('checkout', 'main');
    await writeFile(join(dir, 'order.ts'), 'export const tries = 2;\n');
    await git('add', '.');
    await git('commit', '-m', 'update main');
    await git('update-ref', 'refs/remotes/origin/main', 'HEAD');
    await git('checkout', 'feature');
    await git('branch', '-f', 'main', 'feature');

    const source = await localBranchReviewSource(dir);
    expect(source.meta).toMatchObject({ branch: 'feature', base: 'origin/main' });
    expect(source.meta.body).toContain('changes added to origin/main');
    expect(source.files.map((file) => file.id)).toEqual(['order.ts']);
    expect(source.diffs['order.ts'].some((row) => row.t === 'add' && row.c.includes('tries = 1'))).toBe(true);
  });
});
