import { expect, it } from 'vitest';
import { ago, summarizeMonitorActivity } from './monitor-summary.js';

const HOUR = 60 * 60_000;
const now = Date.UTC(2026, 9, 22, 12, 30);

it('summarizes the last poll, 24-hour totals and hourly columns', () => {
  const summary = summarizeMonitorActivity({
    runs: [
      { startedAt: now - 60_000, finishedAt: now - 50_000, checkouts: 4, eventCount: 2, errorCount: 1 },
      { startedAt: now - 2 * HOUR, finishedAt: now - 2 * HOUR, eventCount: 0, errorCount: 0 },
      { startedAt: now - 30 * HOUR, finishedAt: now - 30 * HOUR, eventCount: 9 },
    ],
    dispatches: [
      { id: 'a', at: now - 40_000, kind: 'ci', status: 'delivered' },
      { id: 'b', at: now - 40_000, kind: 'comments', status: 'queued' },
      { id: 'c', at: now - 3 * HOUR, kind: 'conflict', status: 'start-failed' },
      { id: 'd', at: now - 26 * HOUR, kind: 'ci', status: 'delivered' },
    ],
  }, now);

  expect(summary.last.checkouts).toBe(4);
  expect(summary.nextAt).toBe(now - 50_000 + 5 * 60_000);
  expect(summary.stale).toBe(false);
  expect(summary.totals).toEqual({
    checks: 2, events: 2, errors: 1, tasks: { ci: 1, comments: 1, conflict: 1 }, delivered: 1, failed: 1, waiting: 1,
  });
  expect(summary.hours).toHaveLength(24);
  expect(summary.hours.at(-1)).toMatchObject({ checks: 1, events: 2, tasks: 2 });
  expect(summary.hours.at(-3)).toMatchObject({ checks: 1, events: 0, tasks: 0 });
  expect(summary.dispatches.map((entry) => entry.id)).toEqual(['a', 'b', 'c', 'd']);
});

it('flags a monitor that has not finished a poll recently', () => {
  expect(summarizeMonitorActivity(null, now)).toMatchObject({ last: null, stale: true, nextAt: null });
  expect(summarizeMonitorActivity({ runs: [{ startedAt: now - HOUR, finishedAt: now - HOUR }] }, now).stale).toBe(true);
  expect(ago(now - 3 * 60_000, now)).toBe('3 min ago');
});
