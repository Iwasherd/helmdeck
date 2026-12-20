import { describe, expect, it } from 'vitest';
import { codexWindowLabel, normalizeCodexRateLimits } from './codex-rate-limits.js';

describe('Codex rate limits', () => {
  it('normalizes every account limit window without duplicating the legacy bucket', () => {
    const normalized = normalizeCodexRateLimits({
      rateLimits: {
        limitId: 'codex',
        primary: { usedPercent: 9, windowDurationMins: 10_080, resetsAt: 1_800_000_000 },
        planType: 'pro',
      },
      rateLimitsByLimitId: {
        codex: {
          limitId: 'codex',
          primary: { usedPercent: 9, windowDurationMins: 10_080, resetsAt: 1_800_000_000 },
          planType: 'pro',
        },
        spark: {
          limitId: 'spark', limitName: 'Codex Spark', planType: 'pro',
          primary: { usedPercent: 4, windowDurationMins: 300, resetsAt: 1_800_000_100 },
          secondary: { usedPercent: 22, windowDurationMins: 10_080, resetsAt: 1_800_000_200 },
        },
      },
      rateLimitResetCredits: { availableCount: 1 },
    }, { fetchedAt: 123 });

    expect(normalized).toMatchObject({ fetchedAt: 123, stale: false, planType: 'pro', resetCredits: 1 });
    expect(normalized.windows).toHaveLength(3);
    expect(normalized.windows).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'codex:primary', label: 'Codex 7-day', utilization: 9 }),
      expect.objectContaining({ id: 'spark:primary', label: 'Codex Spark 5-hour', utilization: 4 }),
      expect.objectContaining({ id: 'spark:secondary', label: 'Codex Spark 7-day', utilization: 22 }),
    ]));
    expect(normalized.windows[0].resetsAt).toBe('2027-01-15T08:00:00.000Z');
  });

  it('formats common quota durations', () => {
    expect(codexWindowLabel(300)).toBe('5-hour');
    expect(codexWindowLabel(10_080)).toBe('7-day');
    expect(codexWindowLabel(43_200)).toBe('30-day');
  });
});
