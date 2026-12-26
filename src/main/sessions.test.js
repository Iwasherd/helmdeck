import { describe, expect, it, vi } from 'vitest';
import {
  buildClaudeRuntimeConfig,
  claudeSessionEnv,
  CLAUDE_AUTO_COMPACT_TOKENS,
  conflictToolPermission,
  DEFAULT_CLAUDE_EFFORT,
  normalizeClaudeEffort,
  semanticReviewToolPermission,
  taskMetadataToolPermission,
  ticketStartToolPermission,
  SessionManager,
} from './sessions.js';

describe('Claude live model changes', () => {
  it('preserves the CLI rejection reason instead of swallowing it', async () => {
    const manager = new SessionManager({});
    manager.sessions.set('p', {
      q: { setModel: vi.fn().mockRejectedValue(new Error('version 2.1.280 or newer is required')) },
    });
    await expect(manager.setModel('p', 'claude-opus-5-5')).rejects.toThrow('2.1.280');
  });

  it('only acknowledges the same live session and forwards default correctly', async () => {
    const manager = new SessionManager({});
    const setModel = vi.fn().mockResolvedValue(undefined);
    manager.sessions.set('p', { q: { setModel } });
    expect(await manager.setModel('p', '')).toBe(true);
    expect(setModel).toHaveBeenCalledWith(undefined);
    setModel.mockImplementationOnce(async () => { manager.sessions.delete('p'); });
    expect(await manager.setModel('p', 'opus')).toBe(false);
    expect(await manager.setModel('missing', 'opus')).toBe(false);
  });
});

describe('conflictToolPermission', () => {
  it('allows repository reads and edits only reported conflict files', () => {
    const cwd = '/repo';
    const conflicts = ['src/conflicted.js'];

    expect(conflictToolPermission(cwd, conflicts, 'Read', { file_path: '/repo/src/context.js' }).behavior).toBe('allow');
    expect(conflictToolPermission(cwd, conflicts, 'Edit', { file_path: '/repo/src/conflicted.js' }).behavior).toBe('allow');
    expect(conflictToolPermission(cwd, conflicts, 'Edit', { file_path: '/repo/src/other.js' }).behavior).toBe('deny');
    expect(conflictToolPermission(cwd, conflicts, 'Read', { file_path: '/etc/passwd' }).behavior).toBe('deny');
    expect(conflictToolPermission(cwd, conflicts, 'Bash', { command: 'git rebase --continue' }).behavior).toBe('deny');
  });
});

describe('taskMetadataToolPermission', () => {
  it('allows checkout reads and tracker lookups while denying writes', () => {
    const cwd = '/repo';

    expect(taskMetadataToolPermission(cwd, 'Read', { file_path: '/repo/AGENTS.md' }).behavior).toBe('allow');
    expect(taskMetadataToolPermission(cwd, 'Bash', { command: 'jira issue view AIR-42 --json' }).behavior).toBe('allow');
    expect(taskMetadataToolPermission(cwd, 'Bash', { command: 'jira issue transition AIR-42 Done' }).behavior).toBe('deny');
    expect(taskMetadataToolPermission(cwd, 'Write', { file_path: '/repo/task.json' }).behavior).toBe('deny');
    expect(taskMetadataToolPermission(cwd, 'Read', { file_path: '/etc/passwd' }).behavior).toBe('deny');
    expect(taskMetadataToolPermission(cwd, 'Read', { file_path: '/repo/.env.local.linear' }).behavior).toBe('deny');
    expect(taskMetadataToolPermission(cwd, 'mcp__claude_ai_Atlassian_Rovo__searchJiraIssuesUsingJql', {}).behavior).toBe('allow');
    expect(taskMetadataToolPermission(cwd, 'mcp__knowledge__kb_search', {}).behavior).toBe('allow');
    expect(taskMetadataToolPermission(cwd, 'mcp__claude_ai_Atlassian_Rovo__transitionJiraIssue', {}).behavior).toBe('deny');
  });
});

describe('ticketStartToolPermission', () => {
  it('allows tracker reads plus a single status transition, denying other mutations', () => {
    const cwd = '/repo';
    expect(ticketStartToolPermission(cwd, 'Read', { file_path: '/repo/AGENTS.md' }).behavior).toBe('allow');
    expect(ticketStartToolPermission(cwd, 'mcp__claude_ai_Atlassian_Rovo__getTransitionsForJiraIssue', {}).behavior).toBe('allow');
    expect(ticketStartToolPermission(cwd, 'mcp__claude_ai_Atlassian_Rovo__transitionJiraIssue', {}).behavior).toBe('allow');
    expect(ticketStartToolPermission(cwd, 'Bash', { command: 'jira issue move AIR-42 "In Progress"' }).behavior).toBe('allow');
    expect(ticketStartToolPermission(cwd, 'mcp__claude_ai_Atlassian_Rovo__addCommentToJiraIssue', {}).behavior).toBe('deny');
    expect(ticketStartToolPermission(cwd, 'mcp__claude_ai_Atlassian_Rovo__editJiraIssue', {}).behavior).toBe('deny');
    expect(ticketStartToolPermission(cwd, 'Write', { file_path: '/repo/x' }).behavior).toBe('deny');
  });
});

describe('semanticReviewToolPermission', () => {
  it('allows source and diff inspection while denying edits and secrets', () => {
    const cwd = '/repo';
    expect(semanticReviewToolPermission(cwd, 'Read', { file_path: '/repo/src/app.ts' }).behavior).toBe('allow');
    expect(semanticReviewToolPermission(cwd, 'Bash', { command: 'git diff HEAD -- src/app.ts' }).behavior).toBe('allow');
    expect(semanticReviewToolPermission(cwd, 'Bash', { command: 'git restore src/app.ts' }).behavior).toBe('deny');
    expect(semanticReviewToolPermission(cwd, 'Read', { file_path: '/repo/.env' }).behavior).toBe('deny');
    expect(semanticReviewToolPermission(cwd, 'Edit', { file_path: '/repo/src/app.ts' }).behavior).toBe('deny');
  });
});

describe('Claude session runtime configuration', () => {
  it('compacts long context without limiting turns or subagents', () => {
    const config = buildClaudeRuntimeConfig({ excludes: ['private'], claudeEffort: '' }, 'Project rules');

    expect(config.effort).toBe(DEFAULT_CLAUDE_EFFORT);
    expect(config.settings).toMatchObject({
      autoCompactEnabled: true,
      autoCompactWindow: CLAUDE_AUTO_COMPACT_TOKENS,
      effortLevel: DEFAULT_CLAUDE_EFFORT,
      permissions: { deny: expect.arrayContaining(['Read(private)', 'Grep(private/**)']) },
    });
    expect(config.settings.permissions).not.toHaveProperty('allow');
    expect(buildClaudeRuntimeConfig({}, '', '/data/tasks').settings.permissions).toEqual({ allow: ['Read(//data/tasks/**)'] });
    expect(config).not.toHaveProperty('maxTurns');
    expect(config).not.toHaveProperty('maxBudgetUsd');
    expect(config.systemPrompt.append).toContain('Use subagents only when they save main-context tokens');
    expect(config.systemPrompt.append).toContain('Project rules');
    expect(config.systemPrompt.append).toContain('Simple implementation by default');
    expect(config.systemPrompt.append).toContain('Subagent delegation (only when it pays off)');
    expect(config.systemPrompt.append).toContain('ASD-STE100');
  });

  it('runs subagents on sonnet by default and never passes an API key', () => {
    const env = claudeSessionEnv({ PATH: '/bin', ANTHROPIC_API_KEY: 'k' });
    expect(env).toMatchObject({ PATH: '/bin', ANTHROPIC_API_KEY: undefined, CLAUDE_CODE_SUBAGENT_MODEL: 'sonnet' });
    expect(claudeSessionEnv({ CLAUDE_CODE_SUBAGENT_MODEL: 'haiku' }).CLAUDE_CODE_SUBAGENT_MODEL).toBe('haiku');
  });

  it('accepts supported effort levels and falls back safely', () => {
    expect(normalizeClaudeEffort('medium')).toBe('medium');
    expect(normalizeClaudeEffort('xhigh')).toBe('xhigh');
    expect(normalizeClaudeEffort('maximum')).toBe('high');
  });
});
