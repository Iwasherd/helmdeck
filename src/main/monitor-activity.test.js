import { expect, it, vi } from 'vitest';
import { createMonitorActivity } from './monitor-activity.js';

it('records polls and dispatch delivery history, persists and survives a restart', () => {
  let stored = null;
  let clock = 1000;
  const publish = vi.fn();
  const opts = { load: () => stored, save: (value) => { stored = structuredClone(value); }, publish, now: () => clock };
  const activity = createMonitorActivity(opts);
  activity.recordRun({ startedAt: 900, checkouts: 3, mrs: 2, events: 1, tasks: { ci: 1, comments: 0, conflict: 0 }, errors: [] });
  const entry = activity.recordDispatch({ id: 'wt', name: 'AIR-12', dir: '/wt' }, { kind: 'ci', label: 'CI failed' });
  clock = 2000;
  expect(activity.updateDispatch(entry.id, 'queued')).toBe(true);
  clock = 3000;
  activity.updateDispatch(entry.id, 'delivered');
  expect(activity.updateDispatch('missing', 'delivered')).toBe(false);

  const restarted = createMonitorActivity(opts).snapshot();
  expect(restarted.runs).toHaveLength(1);
  expect(restarted.dispatches[0]).toMatchObject({ projectName: 'AIR-12', kind: 'ci', status: 'delivered' });
  expect(restarted.dispatches[0].history.map((step) => [step.status, step.at])).toEqual([['sent', 1000], ['queued', 2000], ['delivered', 3000]]);
  expect(publish).toHaveBeenLastCalledWith(restarted);
});

it('keeps only the most recent polls', () => {
  const activity = createMonitorActivity({ load: () => null, save: () => {}, publish: () => {}, runLimit: 2 });
  for (const startedAt of [1, 2, 3]) activity.recordRun({ startedAt });
  expect(activity.snapshot().runs.map((run) => run.startedAt)).toEqual([3, 2]);
});

it('drops error details from older polls but keeps their counts', () => {
  const activity = createMonitorActivity({ load: () => null, save: () => {}, publish: () => {} });
  for (let i = 0; i < 7; i += 1) activity.recordRun({ startedAt: i, errorCount: 1, errors: ['b: review check unavailable (HTTP 502)'] });
  const runs = activity.snapshot().runs;
  expect(runs.slice(0, 5).every((run) => run.errors.length === 1)).toBe(true);
  expect(runs.slice(5).map((run) => [run.errors.length, run.errorCount])).toEqual([[0, 1], [0, 1]]);
});
