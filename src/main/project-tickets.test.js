import { describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { buildAssignedTicketsPrompt, buildTicketAnalysisPrompt, buildTicketStartPrompt, createProjectTicketsService, createStaleTicketsRefresher, listTicketWorktrees, matchTicketWorktrees, parseAssignedTickets, parseTicketStartResult } from './project-tickets.js';
import { ticketBranchName } from '../shared/task-metadata.js';

const issue = (over = {}) => ({ key: 'AIR-12', title: 'Repair routing', status: 'In Review', statusCategory: 'in_progress', priorityLabel: 'High', url: 'https://linear.app/acme/issue/AIR-12', ...over });
const output = (over = {}) => JSON.stringify({ live: true, complete: true, provider: 'linear', scope: 'Acme', assignee: 'user-123', tickets: [issue()], ...over });
const project = { id: 'root', name: 'main', dir: '/repo' };

describe('assigned project tickets', () => {
  it('rejects failed, incomplete, and unidentified-user lookups instead of reporting an empty list', () => {
    expect(() => parseAssignedTickets(output({ live: false, error: 'Not authenticated' }))).toThrow('Not authenticated');
    expect(() => parseAssignedTickets(output({ complete: false }))).toThrow('every page');
    expect(() => parseAssignedTickets(output({ assignee: '' }))).toThrow('assignee');
    expect(() => parseAssignedTickets(output({ tickets: [issue({ url: '' })] }))).toThrow('source URL');
    expect(parseAssignedTickets(output({ tickets: [] })).tickets).toEqual([]);
  });

  it('preserves review/backlog tickets, removes completed/canceled duplicates and sorts by priority', () => {
    const parsed = parseAssignedTickets(output({ tickets: [
      issue({ key: 'AIR-13', priorityRank: 4, status: 'Backlog', statusCategory: 'todo', url: 'https://tracker/13' }),
      issue(), issue(), issue({ status: 'Done', statusCategory: 'done', url: 'https://tracker/14' }),
      issue({ status: 'Canceled', statusCategory: 'canceled', url: 'https://tracker/15' }),
    ] }), 123);
    expect(parsed.tickets.map((t) => t.key)).toEqual(['AIR-12', 'AIR-13']);
    expect(parsed).toMatchObject({ assignee: 'user-123', fetchedAt: 123, scope: 'Acme' });
    const prompt = buildAssignedTicketsPrompt(project, 'Use repository Jira CLI');
    expect(prompt).toContain('Use repository Jira CLI');
    expect(prompt).toContain('Follow every page/cursor');
    expect(prompt).toContain('CURRENT authenticated tracker user');
  });

  it('builds a verdict-first ticket triage prompt with slop detection and Mermaid diagrams', () => {
    const prompt = buildTicketAnalysisPrompt(project, { key: 'AIR-12', title: 'Repair routing', url: 'https://tracker/12', provider: 'jira' }, 'Use repository Jira CLI');
    for (const header of ['## TL;DR', '## 1. Requirements', '## 2. Duplicates', '## 3. What is actually being asked', '## 4. Business sense', '## 5. Codebase impact (KISS & DRY)', '## 6. Recommendation', '## 7. Diagrams']) {
      expect(prompt).toContain(header);
    }
    // TL;DR must precede the detailed sections so a reviewer can triage a queue fast.
    expect(prompt.indexOf('## TL;DR')).toBeLessThan(prompt.indexOf('## 1. Requirements'));
    expect(prompt).toContain('AIR-12');
    expect(prompt).toContain('https://tracker/12');
    expect(prompt).toContain('Use repository Jira CLI');
    expect(prompt).toContain('Checkout: /repo');
    expect(prompt).toContain('AI-generated');
    expect(prompt).toContain('Slop risk');
    expect(prompt).toContain('```mermaid');
    expect(prompt).toContain('read-only');
  });

  it('flags a missing ticket URL instead of fabricating one', () => {
    expect(buildTicketAnalysisPrompt(project, { key: 'AIR-9' })).toContain('not provided');
  });

  it('builds a single-transition start prompt and parses its best-effort result', () => {
    const prompt = buildTicketStartPrompt(project, { key: 'AIR-12', url: 'https://tracker/12', provider: 'jira' });
    expect(prompt).toContain('AIR-12');
    expect(prompt).toContain('in-progress status');
    expect(prompt).toContain('exactly one state transition');
    expect(prompt).toContain('Only transition tickets still in a backlog/todo/open/blocked category');

    expect(parseTicketStartResult('{"live":true,"moved":true,"key":"AIR-12","from":"To Do","to":"In Progress"}'))
      .toEqual({ moved: true, key: 'AIR-12', from: 'To Do', to: 'In Progress', reason: '' });
    expect(parseTicketStartResult('noise {"moved":false,"key":"AIR-12","reason":"already in progress"} tail'))
      .toEqual({ moved: false, key: 'AIR-12', from: '', to: '', reason: 'already in progress' });
    expect(() => parseTicketStartResult('not json')).toThrow('valid JSON');
  });

  it('matches exact issue keys and durable links, without prefix collisions or conflicting links', () => {
    const ticket = parseAssignedTickets(output()).tickets[0];
    const trees = [
      { path: '/wt/right', branch: 'feature/air-12-routing' },
      { path: '/wt/other', branch: 'air-123-routing' },
      { path: '/wt/linked', branch: 'custom-name' },
      { path: '/wt/renamed', branch: 'custom-renamed' },
      { path: '/wt/conflict', branch: 'air-12-old' },
    ];
    const projects = [
      { id: 'linked', dir: '/wt/linked', ticketLink: ticket },
      { id: 'renamed', dir: '/wt/renamed', ticketLink: { ...ticket, url: `${ticket.url}/old-title` } },
      { id: 'conflict', dir: '/wt/conflict', ticketLink: { url: 'https://other-tracker/12' } },
    ];
    expect(matchTicketWorktrees(ticket, trees, projects).map((t) => t.path)).toEqual(['/wt/right', '/wt/linked', '/wt/renamed']);
    expect(matchTicketWorktrees({ ...ticket, key: 'owner/repo#12' }, [{ path: '/x', branch: '12-fix' }], [])).toEqual([]);
    expect(ticketBranchName(ticket)).toBe('air-12-repair-routing');
    expect(ticketBranchName({ ...ticket, branchName: 'air-12-from-tracker' })).toBe('air-12-from-tracker');
  });

  it('coalesces live requests, retains cache on refresh failure and rescans Git on cached reads', async () => {
    let cached = null;
    let finish;
    const runAgent = vi.fn(() => new Promise((r) => { finish = r; }));
    const listWorktrees = vi.fn().mockResolvedValue([]);
    const service = createProjectTicketsService({ load: () => cached, save: (_id, value) => { cached = value; }, runAgent, listWorktrees, listProjects: () => [] });
    const one = service(project);
    const two = service(project);
    expect(runAgent).toHaveBeenCalledTimes(1);
    finish(output());
    await Promise.all([one, two]);
    listWorktrees.mockResolvedValue([{ path: '/wt', branch: 'air-12-fix' }]);
    expect((await service(project)).tickets[0].worktrees).toHaveLength(1);
    expect(runAgent).toHaveBeenCalledTimes(1);
    runAgent.mockRejectedValueOnce(new Error('Tracker unavailable'));
    await expect(service(project, { refresh: true })).rejects.toThrow('Tracker unavailable');
    expect(cached.tickets).toHaveLength(1);
    listWorktrees.mockRejectedValueOnce(new Error('Git failed'));
    expect((await service(project)).worktreeError).toContain('Git failed');
  });

  it('refreshes only loaded lists older than a day and backs off after a failed attempt', async () => {
    const day = 24 * 60 * 60_000;
    let clock = 10 * day;
    const snapshots = { stale: { fetchedAt: clock - day - 1 }, fresh: { fetchedAt: clock - 1000 } };
    const refresh = vi.fn().mockRejectedValueOnce(new Error('Tracker login expired')).mockResolvedValue({});
    const refresher = createStaleTicketsRefresher({
      listProjects: () => [{ id: 'stale' }, { id: 'fresh' }, { id: 'never-opened' }],
      load: (id) => snapshots[id] || null,
      refresh,
      now: () => clock,
    });
    await refresher();
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledWith({ id: 'stale' });
    clock += 5 * 60_000;
    await refresher();
    expect(refresh).toHaveBeenCalledTimes(1);
    clock += 60 * 60_000;
    await refresher();
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('discovers real worktrees created outside Helmdeck, including paths containing spaces', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'deck-tickets-'));
    const root = join(dir, 'main');
    const wt = join(dir, 'ticket checkout');
    try {
      execFileSync('git', ['init', '--quiet', root]);
      execFileSync('git', ['-C', root, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '--quiet', '--allow-empty', '-m', 'Initial']);
      execFileSync('git', ['-C', root, 'worktree', 'add', '--quiet', '-b', 'air-12-fix', wt]);
      expect(await listTicketWorktrees(root)).toEqual([{ path: wt, branch: 'air-12-fix' }]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
