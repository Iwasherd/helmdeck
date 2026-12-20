import { describe, it, expect } from 'vitest';
import { buildProvisionPrompt } from './worktree.js';

const project = { id: 'p1', dir: '/wt/feature-x' };
const parent = { id: 'main', dir: '/repo/main' };
const worktree = {
  label: 'deck.worktree=p1',
  composeProject: 'deck_wt_p1',
  statePath: '/data/worktrees/p1.json',
};

describe('buildProvisionPrompt', () => {
  it('embeds the worktree path, docker label, compose project and state path', () => {
    const out = buildProvisionPrompt(project, { config: null, signals: ['compose'] }, worktree);
    expect(out).toContain('/wt/feature-x');
    expect(out).toContain('deck.worktree=p1');
    expect(out).toContain('-p deck_wt_p1');
    expect(out).toContain('/data/worktrees/p1.json');
  });

  it('inlines .deck/worktree.json when a config is present', () => {
    const config = { setup: 'docker compose -p ${DECK_WT} up -d', teardown: 'docker compose -p ${DECK_WT} down -v' };
    const out = buildProvisionPrompt(project, { config, signals: ['config'] }, worktree);
    expect(out).toContain('.deck/worktree.json');
    expect(out).toContain('"setup"');
    expect(out).toContain('```json');
  });

  it('falls back to AGENTS.md/README guidance when there is no config', () => {
    const out = buildProvisionPrompt(project, { config: null, signals: ['doc:AGENTS.md'] }, worktree);
    expect(out).toContain('AGENTS.md');
    expect(out).not.toContain('```json');
  });

  it('asks the agent to copy every env file from the parent checkout', () => {
    const out = buildProvisionPrompt(project, { config: null, signals: [] }, worktree, parent);
    expect(out).toContain('copy every .env* file');
    expect(out).toContain('/repo/main');
    expect(out).toContain('preserving relative paths and filenames');
  });

  it('still builds a baseline setup prompt when no provisioning signals exist', () => {
    const out = buildProvisionPrompt(project, { config: null, signals: [] }, worktree, parent);
    expect(out).toContain('baseline setup');
    expect(out).toContain('/wt/feature-x');
    expect(out).toContain('/data/worktrees/p1.json');
  });
});
