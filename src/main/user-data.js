// Where Helmdeck keeps its profile (<userData>).
// - HELMDECK_USER_DATA overrides the location (separate test or second profiles).
// - Profiles from before the rename live in <appData>/claude-deck. Helmdeck moves that directory
//   once and leaves a symlink at the old path, so old launchers and services keep working.
import { existsSync, lstatSync, readdirSync, readlinkSync, renameSync, rmdirSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';

export const LEGACY_DIR_NAME = 'claude-deck';

function isSymlink(path) {
  try { return lstatSync(path).isSymbolicLink(); } catch { return false; }
}

// Electron creates an empty userData directory before app code runs; that is not a profile.
function hasProfile(dir) {
  try { return readdirSync(dir).length > 0; } catch { return false; }
}

function processAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (err) { return err?.code === 'EPERM'; }
}

// Chromium keeps a SingletonLock symlink ("<host>-<pid>") in the profile while an instance runs.
// A crash can leave it behind, so the lock only counts while its process is alive.
export function lockHeld(dir, isAlive = processAlive) {
  let target;
  try { target = readlinkSync(join(dir, 'SingletonLock')); } catch { return false; }
  const pid = Number(/-(\d+)$/.exec(target)?.[1]);
  return Number.isSafeInteger(pid) && pid > 0 ? isAlive(pid) : true;
}

export function resolveUserData({ appData, userData, env = process.env, log = () => {} }) {
  if (env.HELMDECK_USER_DATA) return { path: env.HELMDECK_USER_DATA, migrated: false };
  const legacy = join(appData, LEGACY_DIR_NAME);
  if (hasProfile(userData) || !existsSync(legacy) || isSymlink(legacy)) return { path: userData, migrated: false };
  // An old instance still runs on the legacy profile: share it until that instance stops.
  if (lockHeld(legacy)) return { path: legacy, migrated: false };
  try {
    if (existsSync(userData)) rmdirSync(userData);
    renameSync(legacy, userData);
  } catch (err) {
    log(`[user-data] could not move ${legacy}: ${err?.message || err}`);
    return { path: legacy, migrated: false };
  }
  try { symlinkSync(userData, legacy); } catch { /* the move is what matters */ }
  log(`[user-data] moved ${legacy} to ${userData}`);
  return { path: userData, migrated: true };
}
