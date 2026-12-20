import { describe, expect, it, vi } from 'vitest';
import { buildTaskMetadataPrompt, projectTaskDue, readProjectTask, readReviewTask } from './project-task-metadata.js';

describe('project task metadata', () => {
  it('tells the agent to discover repo-specific tracker tooling without mutations', () => {
    const prompt = buildTaskMetadataPrompt(
      { dir: '/repo', name: 'air-42-fix-sync' },
      'air-42-fix-sync',
    );

    expect(prompt).toContain('AGENTS.md/CLAUDE.md');
    expect(prompt).toContain('Linear, Jira, GitHub Issues');
    expect(prompt).toContain('Do not modify the repository or tracker');
    expect(prompt).toContain('"priorityRank": 0');
  });

  it('normalizes the JSON returned by the read-only agent', async () => {
    const runAgent = vi.fn().mockResolvedValue(JSON.stringify({
      linked: true,
      live: true,
      provider: 'Jira',
      key: 'PAY-7',
      title: 'Repair settlement',
      status: 'In Progress',
      priorityLabel: 'High',
    }));

    const task = await readProjectTask({ dir: '/not-a-repo', name: 'PAY-7' }, runAgent, 456);

    expect(runAgent).toHaveBeenCalledOnce();
    expect(task).toMatchObject({
      phase: 'ready', provider: 'jira', key: 'PAY-7', statusCategory: 'in_progress', priorityRank: 1, fetchedAt: 456,
    });
  });

  it('uses the selected review branch and description to resolve its live task', async () => {
    const runAgent = vi.fn().mockResolvedValue(JSON.stringify({
      linked: true, live: true, provider: 'linear', key: 'AIR-3037', title: 'Fix booking', status: 'Started',
    }));
    await readReviewTask(
      { dir: '/repo', name: 'acme' },
      { ref: '!3767', branch: 'air-3037-fix-booking', title: 'Fix booking', description: 'Implements AIR-3037' },
      runAgent,
      789,
    );
    const prompt = runAgent.mock.calls[0][0];
    expect(prompt).toContain('Selected code review target');
    expect(prompt).toContain('air-3037-fix-booking');
    expect(prompt).toContain('Implements AIR-3037');
  });
});

describe('projectTaskDue', () => {
  const HOUR = 60 * 60_000;
  const now = 100 * HOUR;
  it('re-reads open tasks every 3 hours and settled or unlinked ones daily', () => {
    expect(projectTaskDue(null, now)).toBe(true);
    expect(projectTaskDue({ phase: 'pending' }, now)).toBe(true);
    expect(projectTaskDue({ phase: 'ready', statusCategory: 'in_progress', fetchedAt: now - 2 * HOUR }, now)).toBe(false);
    expect(projectTaskDue({ phase: 'ready', statusCategory: 'in_progress', fetchedAt: now - 3 * HOUR }, now)).toBe(true);
    expect(projectTaskDue({ phase: 'ready', statusCategory: 'done', fetchedAt: now - 5 * HOUR }, now)).toBe(false);
    expect(projectTaskDue({ phase: 'unlinked', fetchedAt: now - 25 * HOUR }, now)).toBe(true);
  });
  it('backs off after a failed refresh instead of retrying every poll', () => {
    expect(projectTaskDue({ phase: 'ready', statusCategory: 'todo', fetchedAt: now - 5 * HOUR, lastRefreshAttemptAt: now - 60_000 }, now)).toBe(false);
    expect(projectTaskDue({ phase: 'error', fetchedAt: now - 60_000 }, now)).toBe(false);
  });
});
