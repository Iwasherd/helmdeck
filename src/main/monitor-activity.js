import { randomUUID } from 'node:crypto';

const DETAILED_RUNS = 5;

// Recent MR-monitor activity for the inbox "Monitor" view: one entry per poll (what was
// checked and found) and one per dispatched task with its delivery history.
export function createMonitorActivity({ load, save, publish, runLimit = 300, dispatchLimit = 200, now = Date.now }) {
  let state;
  function current() {
    if (!state) {
      const stored = load();
      state = {
        runs: Array.isArray(stored?.runs) ? stored.runs : [],
        dispatches: Array.isArray(stored?.dispatches) ? stored.dispatches : [],
      };
    }
    return state;
  }
  function snapshot() { return structuredClone(current()); }
  function commit(next) {
    // Only the latest polls keep their error list; older ones keep the count to stay small.
    const runs = next.runs.slice(0, runLimit).map((run, index) => (index < DETAILED_RUNS || !run.errors?.length ? run : { ...run, errors: [] }));
    state = { runs, dispatches: next.dispatches.slice(0, dispatchLimit) };
    save(state);
    publish(snapshot());
  }
  return {
    snapshot,
    recordRun(run) {
      const s = current();
      commit({ ...s, runs: [run, ...s.runs] });
    },
    recordDispatch(project, task) {
      const at = now();
      const entry = {
        id: randomUUID(), at, projectId: project.id, projectName: project.name || '', dir: project.dir || '',
        kind: task.kind, label: task.label, status: 'sent', detail: '', history: [{ status: 'sent', at }],
      };
      const s = current();
      commit({ ...s, dispatches: [entry, ...s.dispatches] });
      return entry;
    },
    updateDispatch(id, status, detail = '') {
      const s = current();
      if (!s.dispatches.some((entry) => entry.id === id)) return false;
      const at = now();
      commit({
        ...s,
        dispatches: s.dispatches.map((entry) => entry.id === id
          ? { ...entry, status, detail, history: [...entry.history, { status, at, ...(detail ? { detail } : {}) }] }
          : entry),
      });
      return true;
    },
  };
}
