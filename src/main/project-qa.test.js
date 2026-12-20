import { access, mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { prepareProjectQa } from './project-qa.js';

let sandbox;
let root;
let checkout;
let runner;

beforeEach(async () => {
  sandbox = await mkdtemp(join(tmpdir(), 'deck-project-qa-'));
  root = join(sandbox, 'project');
  checkout = join(root, 'worktree');
  runner = join(root, '.deck', 'qa.sh');
  await mkdir(join(root, '.deck'), { recursive: true });
  await mkdir(checkout);
});

afterEach(async () => {
  await rm(sandbox, { recursive: true, force: true });
});

test('returns the setup paths when the project has no profile or .deck directory', async () => {
  await rm(join(root, '.deck'), { recursive: true });

  await expect(prepareProjectQa(root, checkout)).resolves.toEqual({
    base: root,
    profile: runner,
    checkout,
  });
});

test('prepares the existing profile for the selected worktree without running it', async () => {
  await writeFile(runner, 'touch report.txt\n');

  await expect(prepareProjectQa(root, checkout)).resolves.toEqual({
    base: root,
    profile: runner,
    checkout,
  });
  await expect(access(join(root, 'report.txt'))).rejects.toMatchObject({ code: 'ENOENT' });
});

test('uses the profile in a registered checkout outside the root folder', async () => {
  const external = join(sandbox, 'external');
  await mkdir(join(external, '.deck'), { recursive: true });
  const profile = join(external, '.deck', 'qa.sh');
  await writeFile(profile, 'exit 0\n');

  await expect(prepareProjectQa(root, external)).resolves.toEqual({
    base: external,
    profile,
    checkout: external,
  });
});

test('rejects a runner linked outside the project', async () => {
  const outside = join(sandbox, 'outside.sh');
  await writeFile(outside, 'exit 0');
  await symlink(outside, runner);
  await expect(prepareProjectQa(root, checkout)).rejects.toThrow('QA profile is outside');
});

test('does not request profile creation through a .deck directory linked outside the project', async () => {
  const outside = join(sandbox, 'outside');
  await mkdir(outside);
  await rm(join(root, '.deck'), { recursive: true });
  await symlink(outside, join(root, '.deck'));

  await expect(prepareProjectQa(root, checkout)).rejects.toThrow('QA profile is outside');
});

test('rejects a dangling profile symlink as a setup target', async () => {
  await symlink(join(sandbox, 'missing.sh'), runner);

  await expect(prepareProjectQa(root, checkout)).rejects.toMatchObject({ code: 'ENOENT' });
});
