import { lstat, realpath } from 'node:fs/promises';
import { isAbsolute, join, relative, sep } from 'node:path';

function isInside(root, path) {
  const name = relative(root, path);
  return name !== '..' && !name.startsWith(`..${sep}`) && !isAbsolute(name);
}

async function resolveIfPresent(path) {
  // Resolve existing entries separately so dangling symlinks are errors, not setup targets.
  const entry = await lstat(path).catch((error) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  return entry ? realpath(path) : null;
}

async function findProfile(base) {
  const profile = join(base, '.deck', 'qa.sh');
  const directory = await resolveIfPresent(join(base, '.deck'));
  if (directory && !isInside(base, directory)) throw new Error('The QA profile is outside the project folder.');
  const runner = directory && await resolveIfPresent(profile);
  if (runner && !isInside(base, runner)) throw new Error('The QA profile is outside the project folder.');
  return { base, profile, runner };
}

// The caller resolves the selected checkout and its registered root from Helmdeck's project store.
export async function prepareProjectQa(rootDir, selectedDir) {
  const [root, selected] = await Promise.all([realpath(rootDir), realpath(selectedDir)]);
  let qa = await findProfile(root);
  if (!qa.runner && selected !== root) {
    const local = await findProfile(selected);
    if (local.runner || !isInside(root, selected)) qa = local;
  }
  return { base: qa.base, profile: qa.runner || qa.profile, checkout: selected };
}
