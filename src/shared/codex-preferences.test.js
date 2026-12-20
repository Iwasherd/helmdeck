import { describe, expect, it } from 'vitest';
import {
  applyCodexPreferences,
  codexPreferencePatch,
  normalizeCodexPreferenceStore,
} from './codex-preferences.js';

describe('Codex preferences', () => {
  it('keeps only explicitly supplied Codex preference fields', () => {
    expect(codexPreferencePatch({ codexModel: 'gpt-5.6-sol', codexEffort: undefined, name: 'ignored' })).toEqual({
      codexModel: 'gpt-5.6-sol',
      codexEffort: '',
    });
  });

  it('applies preferences to Codex and legacy projects but leaves Claude projects alone', () => {
    const projects = [
      { id: 'codex', engine: 'codex' },
      { id: 'legacy' },
      { id: 'claude', engine: 'claude', codexEffort: 'high' },
    ];

    applyCodexPreferences(projects, { codexEffort: 'xhigh', codexServiceTier: 'priority' });

    expect(projects[0]).toMatchObject({ codexEffort: 'xhigh', codexServiceTier: 'priority' });
    expect(projects[1]).toMatchObject({ codexEffort: 'xhigh', codexServiceTier: 'priority' });
    expect(projects[2]).toMatchObject({ codexEffort: 'high' });
    expect(projects[2]).not.toHaveProperty('codexServiceTier');
  });

  it('migrates defaults from the last opened Codex project and synchronizes existing sessions', () => {
    const data = {
      lastOpenedProjectId: 'active',
      projects: [
        { id: 'other', engine: 'codex', codexModel: 'old', codexEffort: 'low' },
        { id: 'active', engine: 'codex', codexModel: 'gpt-5.6-sol', codexEffort: 'high', codexServiceTier: 'priority' },
        { id: 'claude', engine: 'claude', model: 'opus' },
      ],
    };

    expect(normalizeCodexPreferenceStore(data)).toBeGreaterThan(0);
    expect(data.codexDefaults).toEqual({
      codexModel: 'gpt-5.6-sol',
      codexEffort: 'high',
      codexServiceTier: 'priority',
    });
    expect(data.projects[0]).toMatchObject(data.codexDefaults);
    expect(data.projects[2]).not.toHaveProperty('codexModel');
  });
});
