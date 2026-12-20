import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { worktreeMeta, inspectWorktreeRules } from './worktree.js';

describe('worktreeMeta', () => {
  it('derives the docker label, compose project and state path from the id', () => {
    const m = worktreeMeta('abcd1234-5678-90ab-cdef-1234567890ab', '/data');
    expect(m.label).toBe('deck.worktree=abcd1234-5678-90ab-cdef-1234567890ab');
    expect(m.composeProject).toBe('deck_wt_abcd12345678'); // hyphens stripped, first 12 chars
    expect(m.statePath).toBe('/data/worktrees/abcd1234-5678-90ab-cdef-1234567890ab.json');
  });
});

describe('inspectWorktreeRules', () => {
  let dir;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'wt-rules-')); });
  afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

  it('returns provision:false for a repo with no setup signals', () => {
    const r = inspectWorktreeRules(dir);
    expect(r.provision).toBe(false);
    expect(r.signals).toEqual([]);
    expect(r.config).toBe(null);
  });

  it('reads .deck/worktree.json and reports a config signal', () => {
    mkdirSync(join(dir, '.deck'));
    writeFileSync(join(dir, '.deck', 'worktree.json'), JSON.stringify({ setup: 'up', teardown: 'down' }));
    const r = inspectWorktreeRules(dir);
    expect(r.provision).toBe(true);
    expect(r.signals).toContain('config');
    expect(r.config).toEqual({ setup: 'up', teardown: 'down' });
  });

  it('detects a docker-compose file as a signal', () => {
    writeFileSync(join(dir, 'docker-compose.yml'), 'services: {}');
    const r = inspectWorktreeRules(dir);
    expect(r.provision).toBe(true);
    expect(r.signals).toContain('compose');
    expect(r.config).toBe(null);
  });

  it('detects a "worktree" mention in AGENTS.md', () => {
    writeFileSync(join(dir, 'AGENTS.md'), '# Setup\nSpin up the DB per worktree.');
    const r = inspectWorktreeRules(dir);
    expect(r.provision).toBe(true);
    expect(r.signals).toContain('doc:AGENTS.md');
  });

  it('ignores docs without a worktree mention (pure frontend)', () => {
    writeFileSync(join(dir, 'README.md'), '# Hello\njust a frontend app.');
    const r = inspectWorktreeRules(dir);
    expect(r.provision).toBe(false);
  });
});
