import { afterEach, describe, expect, it } from 'vitest';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { lockHeld, resolveUserData } from './user-data.js';

describe('resolveUserData', () => {
  let appData;
  afterEach(() => { if (appData) rmSync(appData, { recursive: true, force: true }); appData = null; });

  function setup() {
    appData = mkdtempSync(join(tmpdir(), 'helmdeck-appdata-'));
    return { legacy: join(appData, 'claude-deck'), userData: join(appData, 'helmdeck') };
  }

  it('moves the legacy profile once and leaves a symlink', () => {
    const { legacy, userData } = setup();
    mkdirSync(legacy);
    mkdirSync(userData); // Electron creates an empty one at startup
    writeFileSync(join(legacy, 'projects.json'), '[]');
    expect(resolveUserData({ appData, userData, env: {} })).toEqual({ path: userData, migrated: true });
    expect(readFileSync(join(userData, 'projects.json'), 'utf8')).toBe('[]');
    expect(lstatSync(legacy).isSymbolicLink()).toBe(true);
    expect(resolveUserData({ appData, userData, env: {} })).toEqual({ path: userData, migrated: false });
  });

  it('keeps using the legacy profile while an old instance holds its lock', () => {
    const { legacy, userData } = setup();
    mkdirSync(legacy);
    symlinkSync(`host-${process.pid}`, join(legacy, 'SingletonLock'));
    expect(resolveUserData({ appData, userData, env: {} })).toEqual({ path: legacy, migrated: false });
    expect(existsSync(userData)).toBe(false);
  });

  it('leaves a fresh install and an explicit override alone', () => {
    const { userData } = setup();
    expect(resolveUserData({ appData, userData, env: {} })).toEqual({ path: userData, migrated: false });
    expect(resolveUserData({ appData, userData, env: { HELMDECK_USER_DATA: '/tmp/x' } })).toEqual({ path: '/tmp/x', migrated: false });
  });

  it('ignores a lock left behind by a process that is gone', () => {
    const { legacy } = setup();
    mkdirSync(legacy);
    symlinkSync('host-4242', join(legacy, 'SingletonLock'));
    expect(lockHeld(legacy, () => false)).toBe(false);
    expect(lockHeld(legacy, (pid) => pid === 4242)).toBe(true);
  });
});
