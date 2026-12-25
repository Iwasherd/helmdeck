import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { groupByCheckout, parseGitStatus, workspaceChanges, workspaceFileDiff } from './git-workspace.js';
import { remoteGitDiff, remoteGitStatus } from './remote-api.js';

let root;
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd, stdio: ['pipe', 'pipe', 'pipe'] });

function checkout(dir, branch = 'main') {
  mkdirSync(join(dir, 'src'), { recursive: true });
  writeFileSync(join(dir, 'src', 'a.js'), 'one\n');
  git(dir, 'init', '-q', '-b', branch);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-qm', 'init');
}

beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'deck-workspace-')); });
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('git workspace', () => {
  it('parses changed and renamed files', () => {
    expect(parseGitStatus(' M src/a.js\nR  old.js -> new.js\n?? note.md\n')).toEqual([
      { status: 'M', path: 'src/a.js' },
      { status: 'R', path: 'new.js', oldPath: 'old.js' },
      { status: '??', path: 'note.md' },
    ]);
  });

  it('keeps the plain result for a project that is a checkout itself', async () => {
    checkout(root);
    checkout(join(root, 'vendor'));
    writeFileSync(join(root, 'src', 'a.js'), 'two\n');
    writeFileSync(join(root, 'vendor', 'src', 'a.js'), 'two\n');
    expect(await workspaceChanges(root)).toEqual([
      { status: 'M', path: 'src/a.js' },
      { status: '??', path: 'vendor/' },
    ]);
    expect(await workspaceFileDiff(root, 'src/a.js')).toContain('+++ b/src/a.js');
  });

  it('collects changes from checkouts one level down and skips clean, deeper and broken ones', async () => {
    checkout(join(root, 'api'), 'dev');
    checkout(join(root, 'clean'));
    checkout(join(root, 'group', 'deep'));
    mkdirSync(join(root, 'broken', '.git'), { recursive: true });
    writeFileSync(join(root, 'api', 'src', 'a.js'), 'two\n');
    writeFileSync(join(root, 'api', 'new.js'), 'new\n');
    writeFileSync(join(root, 'group', 'deep', 'src', 'a.js'), 'two\n');
    const changes = [
      { status: 'M', path: 'api/src/a.js', repo: 'api', branch: 'dev' },
      { status: '??', path: 'api/new.js', repo: 'api', branch: 'dev' },
    ];
    expect(await workspaceChanges(root)).toEqual(changes);
    expect(await remoteGitStatus(root)).toEqual({ isRepo: true, changes });
  });

  it('reports a folder without any git', async () => {
    mkdirSync(join(root, 'plain'));
    expect(await workspaceChanges(root)).toBe(null);
    expect(await remoteGitStatus(root)).toEqual({ isRepo: false, changes: [] });
  });

  it('diffs nested files with project paths, so the patch reverts from the project folder', async () => {
    checkout(join(root, 'api'));
    writeFileSync(join(root, 'api', 'src', 'a.js'), 'two\n');
    writeFileSync(join(root, 'api', 'new.js'), 'new\n');
    const { diff } = await remoteGitDiff(root, 'api/src/a.js', { status: 'M' });
    expect(diff).toContain('--- a/api/src/a.js');
    expect((await remoteGitDiff(root, 'api/new.js', { status: '??' })).diff).toContain('+++ b/api/new.js');
    execFileSync('git', ['apply', '-R', '-'], { cwd: root, input: diff });
    expect(readFileSync(join(root, 'api', 'src', 'a.js'), 'utf8')).toBe('one\n');
  });

  it('splits selected files by checkout and refuses files outside of one', async () => {
    checkout(join(root, 'api'));
    checkout(join(root, 'web'));
    expect(await groupByCheckout(root, ['api/src/a.js', 'web/b.js', 'api/c.js'])).toEqual([
      { cwd: join(root, 'api'), prefix: 'api/', files: ['src/a.js', 'c.js'] },
      { cwd: join(root, 'web'), prefix: 'web/', files: ['b.js'] },
    ]);
    await expect(groupByCheckout(root, ['notes.md'])).rejects.toThrow('No git repository');
    await expect(groupByCheckout(root, ['../x/a.js'])).rejects.toThrow('No git repository');
  });
});
