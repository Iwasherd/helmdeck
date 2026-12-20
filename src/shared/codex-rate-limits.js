function finiteNumber(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function resetTime(value) {
  const seconds = finiteNumber(value);
  if (seconds == null || seconds <= 0) return null;
  return new Date(seconds * 1000).toISOString();
}

export function codexWindowLabel(minutes) {
  const value = finiteNumber(minutes);
  if (!value || value <= 0) return 'limit';
  if (value % 1_440 === 0) {
    const days = value / 1_440;
    return `${days}-day`;
  }
  if (value % 60 === 0) {
    const hours = value / 60;
    return `${hours}-hour`;
  }
  return `${value}-minute`;
}

function snapshots(payload = {}) {
  const byId = payload?.rateLimitsByLimitId;
  if (byId && typeof byId === 'object' && !Array.isArray(byId)) {
    const values = Object.values(byId).filter((item) => item && typeof item === 'object');
    if (values.length) return values;
  }
  const legacy = payload?.rateLimits;
  return legacy && typeof legacy === 'object' ? [legacy] : [];
}

// Convert the app-server account/rateLimits/read result into the provider-neutral
// shape consumed by the desktop and mobile usage views. Codex reports reset times
// as epoch seconds, while Claude reports ISO strings, so normalize them here.
export function normalizeCodexRateLimits(payload = {}, {
  fetchedAt = Date.now(),
  stale = false,
  error = null,
} = {}) {
  const limits = snapshots(payload);
  const windows = [];
  for (const snapshot of limits) {
    const limitId = String(snapshot.limitId || 'codex');
    const name = String(snapshot.limitName || (limitId === 'codex' ? 'Codex' : limitId));
    for (const kind of ['primary', 'secondary']) {
      const window = snapshot[kind];
      if (!window || typeof window !== 'object') continue;
      const utilization = finiteNumber(window.usedPercent);
      const durationMins = finiteNumber(window.windowDurationMins);
      windows.push({
        id: `${limitId}:${kind}`,
        limitId,
        name,
        kind,
        label: `${name} ${codexWindowLabel(durationMins)}`,
        utilization: utilization == null ? null : Math.max(0, Math.min(100, utilization)),
        windowDurationMins: durationMins,
        resetsAt: resetTime(window.resetsAt),
      });
    }
  }
  windows.sort((a, b) => (
    a.limitId.localeCompare(b.limitId)
      || Number(a.windowDurationMins || 0) - Number(b.windowDurationMins || 0)
      || a.kind.localeCompare(b.kind)
  ));
  return {
    fetchedAt: Number(fetchedAt || Date.now()),
    stale: !!stale,
    error,
    planType: limits.find((item) => item.planType)?.planType || null,
    windows,
    resetCredits: Number(payload?.rateLimitResetCredits?.availableCount || 0),
  };
}
