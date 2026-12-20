import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/svelte';
import EnvPanel from './EnvPanel.svelte';
import { envStore } from './model.svelte.js';

beforeEach(() => Object.assign(envStore, {
  tab: 'skills', loading: false, hasProject: true, tools: [], hooks: [], skills: [], initSkills: [],
}));
afterEach(() => cleanup());

describe('EnvPanel', () => {
  it('shows No project / Loading states', async () => {
    envStore.hasProject = false;
    const { container, rerender } = render(EnvPanel);
    expect(container.querySelector('.env-empty').textContent).toBe('No project');
    envStore.hasProject = true; envStore.loading = true;
    await rerender({});
    expect(container.querySelector('.env-empty').textContent).toBe('Loading…');
  });

  it('tools tab renders chips', () => {
    envStore.tab = 'tools'; envStore.tools = ['Read', 'Bash'];
    const { container } = render(EnvPanel);
    const chips = [...container.querySelectorAll('.env-chip')].map((c) => c.textContent);
    expect(chips).toEqual(['Read', 'Bash']);
  });

  it('hooks tab groups by source', () => {
    envStore.tab = 'hooks';
    envStore.hooks = [
      { source: 'a/settings.json', event: 'PreToolUse', matcher: 'Bash', command: 'echo hi', path: '/a' },
      { source: 'a/settings.json', event: 'Stop', command: 'echo bye', path: '/a' },
    ];
    const { container } = render(EnvPanel);
    expect(container.querySelectorAll('.env-group').length).toBe(1);
    expect(container.querySelector('.env-group-head').textContent).toBe('a/settings.json');
    expect(container.querySelector('.env-hook-ev').textContent).toBe('PreToolUse · Bash');
    expect(container.querySelectorAll('.env-row').length).toBe(2);
  });

  it('skills tab renders cards; Open/Summarize fire callbacks; init-only as chips', async () => {
    envStore.tab = 'skills';
    envStore.skills = [{ name: 'verify', source: 'project', description: 'd', path: '/s/SKILL.md', dir: '/s' }];
    envStore.initSkills = ['builtin-x'];
    const onOpenSkill = vi.fn(); const onSummarizeSkill = vi.fn();
    const { container, getByText } = render(EnvPanel, { props: { onOpenSkill, onSummarizeSkill } });
    expect(container.querySelector('.env-skill-name').textContent).toBe('verify');
    expect(container.querySelector('.env-chip').textContent).toBe('builtin-x');
    await fireEvent.click(getByText('Open'));
    expect(onOpenSkill).toHaveBeenCalledWith(envStore.skills[0]);
    await fireEvent.click(getByText('Summarize'));
    expect(onSummarizeSkill).toHaveBeenCalledWith(envStore.skills[0]);
  });

  it('empty skills shows No skills found', () => {
    envStore.tab = 'skills';
    const { container } = render(EnvPanel);
    expect(container.querySelector('.env-empty').textContent).toBe('No skills found');
  });
});
