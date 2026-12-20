import { describe, expect, it } from 'vitest';
import {
  compareProjectTasks,
  parseTaskMetadataOutput,
  readOnlyMcpToolAllowed,
  taskMetadataCommandAllowed,
  ticketStatusCommandAllowed,
  ticketStatusMcpToolAllowed,
} from './task-metadata.js';

describe('task metadata', () => {
  it('parses and normalizes a fenced agent snapshot', () => {
    const task = parseTaskMetadataOutput('```json\n{"linked":true,"live":true,"provider":"Linear","key":"air-42","title":"Fix","status":"Started","priority":"Urgent"}\n```', 123);
    expect(task).toMatchObject({
      phase: 'ready', provider: 'linear', key: 'AIR-42', statusCategory: 'in_progress', priorityRank: 0, fetchedAt: 123,
    });
  });

  it('orders linked worktrees by priority, status, freshness, then name', () => {
    const task = (priorityRank, statusCategory, updatedAt = '') => ({ phase: 'ready', linked: true, priorityRank, statusCategory, updatedAt });
    const rows = [
      { name: 'none' },
      { name: 'medium', task: task(2, 'in_progress') },
      { name: 'high todo', task: task(1, 'todo') },
      { name: 'high blocked', task: task(1, 'blocked') },
    ].sort(compareProjectTasks);
    expect(rows.map((row) => row.name)).toEqual(['high blocked', 'high todo', 'medium', 'none']);
  });

  it('allows task reads and denies tracker or repository mutations', () => {
    expect(taskMetadataCommandAllowed('npm --prefix tools/linear_tools run linear -- issue AIR-42 --json')).toBe(true);
    expect(taskMetadataCommandAllowed(['/usr/bin/zsh', '-lc', 'npm --prefix tools/linear_tools run linear -- issue AIR-42 --json'])).toBe(true);
    expect(taskMetadataCommandAllowed('/usr/bin/zsh -lc "jira issue view AIR-42 --json"')).toBe(true);
    expect(taskMetadataCommandAllowed('jira issue view AIR-42 --json')).toBe(true);
    expect(taskMetadataCommandAllowed('git status --short')).toBe(true);
    expect(taskMetadataCommandAllowed('npm --prefix tools/linear_tools run linear -- issues --json')).toBe(true);
    expect(taskMetadataCommandAllowed('linear whoami')).toBe(true);
    expect(taskMetadataCommandAllowed('npm --prefix tools/linear_tools run linear -- projects --json')).toBe(true);
    expect(taskMetadataCommandAllowed('jira issue transition AIR-42 Done')).toBe(false);
    expect(taskMetadataCommandAllowed('npm --prefix tools/linear_tools run linear -- issue AIR-42 --mark-in-progress')).toBe(false);
    expect(taskMetadataCommandAllowed('cat .env.local.linear')).toBe(false);
    expect(taskMetadataCommandAllowed('cat .env > /tmp/env')).toBe(false);
  });

  it('allows read-only MCP tracker and knowledge tools but denies mutations and non-MCP tools', () => {
    expect(readOnlyMcpToolAllowed('mcp__claude_ai_Atlassian_Rovo__searchJiraIssuesUsingJql')).toBe(true);
    expect(readOnlyMcpToolAllowed('mcp__claude_ai_Atlassian_Rovo__atlassianUserInfo')).toBe(true);
    expect(readOnlyMcpToolAllowed('mcp__claude_ai_Atlassian_Rovo__getJiraIssue')).toBe(true);
    expect(readOnlyMcpToolAllowed('mcp__claude_ai_Atlassian_Rovo__lookupJiraAccountId')).toBe(true);
    expect(readOnlyMcpToolAllowed('mcp__knowledge__kb_search')).toBe(true);
    expect(readOnlyMcpToolAllowed('mcp__claude_ai_Atlassian_Rovo__createJiraIssue')).toBe(false);
    expect(readOnlyMcpToolAllowed('mcp__claude_ai_Atlassian_Rovo__editJiraIssue')).toBe(false);
    expect(readOnlyMcpToolAllowed('mcp__claude_ai_Atlassian_Rovo__addCommentToJiraIssue')).toBe(false);
    expect(readOnlyMcpToolAllowed('mcp__claude_ai_Atlassian_Rovo__transitionJiraIssue')).toBe(false);
    expect(readOnlyMcpToolAllowed('mcp__knowledge__kb_save')).toBe(false);
    expect(readOnlyMcpToolAllowed('Bash')).toBe(false);
    expect(readOnlyMcpToolAllowed('Write')).toBe(false);
  });

  it('allows a single ticket status transition but no other tracker mutation', () => {
    expect(ticketStatusMcpToolAllowed('mcp__claude_ai_Atlassian_Rovo__transitionJiraIssue')).toBe(true);
    expect(ticketStatusMcpToolAllowed('mcp__linear__moveIssue')).toBe(true);
    expect(ticketStatusMcpToolAllowed('mcp__claude_ai_Atlassian_Rovo__getTransitionsForJiraIssue')).toBe(false);
    expect(ticketStatusMcpToolAllowed('mcp__claude_ai_Atlassian_Rovo__editJiraIssue')).toBe(false);
    expect(ticketStatusMcpToolAllowed('mcp__claude_ai_Atlassian_Rovo__addCommentToJiraIssue')).toBe(false);
    expect(ticketStatusMcpToolAllowed('mcp__knowledge__kb_save')).toBe(false);
    expect(ticketStatusMcpToolAllowed('Bash')).toBe(false);

    expect(ticketStatusCommandAllowed('jira issue move AIR-42 "In Progress"')).toBe(true);
    expect(ticketStatusCommandAllowed('jira issue transition AIR-42 "In Progress"')).toBe(true);
    expect(ticketStatusCommandAllowed('linear issue update AIR-42 --state "In Progress"')).toBe(true);
    expect(ticketStatusCommandAllowed('jira issue view AIR-42 --json')).toBe(false);
    expect(ticketStatusCommandAllowed('jira issue move AIR-42 Done; rm -rf /')).toBe(false);
    expect(ticketStatusCommandAllowed('jira issue delete AIR-42')).toBe(false);
  });

  it('rejects inferred task metadata that was not fetched live', () => {
    expect(() => parseTaskMetadataOutput('{"linked":true,"live":false,"provider":"linear","key":"AIR-42"}'))
      .toThrow('live tracker lookup');
  });
});
