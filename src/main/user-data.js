// Where Helmdeck keeps its profile (<userData>).
// - HELMDECK_USER_DATA overrides the location (separate test or second profiles).
// - Profiles from before the rename live in <appData>/claude-deck. Helmdeck moves that directory
//   once and leaves a symlink at the old path, so old launchers and services keep working.
import { existsSync, lstatSync, readdirSync, renameSync, rmdirSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';

export const LEGACY_DIR_NAME = 'claude-deck';

function isSymlink(path) {
  try { return lstatSync(path).isSymbolicLink(); } catch { return false; }
}

// Electron creates an empty userData directory before app code runs; that is not a profile.
function hasProfile(dir) {
  try { return readdirSync(dir).length > 0; } catch { return false; }
}

// Chromium keeps a SingletonLock symlink in the profile while an instance runs.
function lockHeld(dir) {
  try { lstatSync(join(dir, 'SingletonLock')); return true; } catch { return false; }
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
