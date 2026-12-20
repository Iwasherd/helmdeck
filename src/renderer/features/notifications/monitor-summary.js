const HOUR = 60 * 60_000;
export const POLL_INTERVAL_MS = 5 * 60_000;
const FAILED = new Set(['failed', 'start-failed']);

export function dispatchOutcome(status) {
  if (status === 'delivered') return 'delivered';
  return FAILED.has(status) ? 'failed' : 'waiting';
}

// Turns the persisted monitor activity into what the Monitor tab shows: the latest poll,
// 24-hour totals and one column per hour (oldest first).
export function summarizeMonitorActivity(activity, now = Date.now()) {
  const runs = activity?.runs || [];
  const dispatches = activity?.dispatches || [];
  const since = now - 24 * HOUR;
  const firstHour = Math.floor(now / HOUR) * HOUR - 23 * HOUR;
  const hours = Array.from({ length: 24 }, (_, i) => ({ at: firstHour + i * HOUR, checks: 0, events: 0, tasks: 0 }));
  const hourOf = (at) => hours[Math.floor((at - firstHour) / HOUR)];
  const totals = { checks: 0, events: 0, errors: 0, tasks: { ci: 0, comments: 0, conflict: 0 }, delivered: 0, failed: 0, waiting: 0 };
  for (const run of runs) {
    const at = run.finishedAt || run.startedAt;
    if (!(at >= since)) continue;
    const events = run.eventCount ?? run.events?.length ?? 0;
    totals.checks += 1;
    totals.events += events;
    totals.errors += run.errorCount ?? run.errors?.length ?? 0;
    const hour = hourOf(at);
    if (hour) { hour.checks += 1; hour.events += events; }
  }
  const recent = dispatches.filter((entry) => entry.at >= since);
  for (const entry of recent) {
    if (entry.kind in totals.tasks) totals.tasks[entry.kind] += 1;
    totals[dispatchOutcome(entry.status)] += 1;
    const hour = hourOf(entry.at);
    if (hour) hour.tasks += 1;
  }
  const last = runs[0] || null;
  return {
    last,
    nextAt: last?.finishedAt ? last.finishedAt + POLL_INTERVAL_MS : null,
    stale: !last?.finishedAt || now - last.finishedAt > 3 * POLL_INTERVAL_MS,
    totals,
    hours,
    dispatches: dispatches.slice(0, 30),
  };
}

export function ago(at, now = Date.now()) {
  const minutes = Math.round((now - at) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours} h ago` : `${Math.round(hours / 24)} d ago`;
}
