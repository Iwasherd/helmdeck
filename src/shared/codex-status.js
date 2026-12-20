function number(value) {
  return Number.isFinite(Number(value)) ? Number(value) : 0;
}

function compactNumber(value, locale) {
  return new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 })
    .format(number(value))
    .replace(/k\b/g, 'K');
}

function resetTime(epochSeconds, locale) {
  if (!epochSeconds) return '';
  return new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(number(epochSeconds) * 1000));
}

function durationLabel(minutes) {
  const mins = number(minutes);
  if (!mins) return '';
  if (mins % 10080 === 0) return `${mins / 10080}w`;
  if (mins % 1440 === 0) return `${mins / 1440}d`;
  if (mins % 60 === 0) return `${mins / 60}h`;
  return `${mins}m`;
}

function limitLine(snapshot, locale) {
  const window = snapshot?.primary;
  if (!window) return null;
  const used = Math.max(0, Math.min(100, number(window.usedPercent)));
  const remaining = Math.max(0, 100 - used);
  const name = snapshot.limitName || (snapshot.limitId === 'codex' ? 'Codex' : snapshot.limitId) || 'Codex';
  const duration = durationLabel(window.windowDurationMins);
  const reset = resetTime(window.resetsAt, locale);
  const suffix = [duration ? `${duration} window` : '', reset ? `resets ${reset}` : ''].filter(Boolean).join(' · ');
  return `${name}: ${used}% used · ${remaining}% remaining${suffix ? ` · ${suffix}` : ''}`;
}

export function formatCodexStatus(status = {}, locale = 'en-GB') {
  const lines = ['Codex status'];
  if (status.threadId) lines.push(`Chat: ${status.threadId}`);
  if (status.model) lines.push(`Model: ${status.model}`);

  const usage = status.tokenUsage;
  const usedTokens = usage?.last?.totalTokens;
  const contextWindow = usage?.modelContextWindow || status.contextWindow;
  if (usedTokens || contextWindow) {
    const context = [usedTokens ? `${compactNumber(usedTokens, locale)} used` : '', contextWindow ? `${compactNumber(contextWindow, locale)} window` : '']
      .filter(Boolean)
      .join(' / ');
    lines.push(`Context: ${context}`);
  }

  const legacy = status.rateLimits?.rateLimits;
  const buckets = status.rateLimits?.rateLimitsByLimitId;
  const snapshots = buckets && typeof buckets === 'object'
    ? Object.values(buckets)
    : (legacy ? [legacy] : []);
  const plan = snapshots.find((item) => item?.planType)?.planType;
  if (plan) lines.push(`Plan: ${plan[0].toUpperCase()}${plan.slice(1)}`);
  for (const snapshot of snapshots) {
    const line = limitLine(snapshot, locale);
    if (line) lines.push(line);
  }

  const resetCredits = status.rateLimits?.rateLimitResetCredits?.availableCount;
  if (Number.isFinite(resetCredits) && resetCredits > 0) lines.push(`Full limit resets available: ${resetCredits}`);
  return lines.join('\n');
}
