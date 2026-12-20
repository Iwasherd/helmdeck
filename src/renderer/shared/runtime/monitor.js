import deck from '../ipc/deck.js';

let seq = 0;

export function monitorEvent(type, payload = {}) {
  try { deck.monitorEvent?.(type, payload); } catch { /* best effort diagnostics */ }
}

export function beginRendererSpan(name, meta = {}) {
  const id = `${name}-${++seq}`;
  const startedAt = performance.now();
  monitorEvent('op:start', { id, name, meta });
  return {
    id,
    end(extra = {}) {
      monitorEvent('op:end', { id, name, durationMs: Math.round(performance.now() - startedAt), ...extra });
    },
    fail(err, extra = {}) {
      monitorEvent('op:error', { id, name, durationMs: Math.round(performance.now() - startedAt), error: err?.message || String(err), ...extra });
    },
  };
}
