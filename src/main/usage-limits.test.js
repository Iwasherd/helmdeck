import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it, vi } from 'vitest';
import { UsageStore } from './usage-store.js';
import { loadUsageLimits } from './usage-limits.js';

describe('usage limits', () => {
  it('combines Claude and account-wide Codex windows without a model turn', async () => {
    const store = new UsageStore(new DatabaseSync(':memory:'));
    const result = await loadUsageLimits({
      force: true,
      store,
      now: () => 500,
      claudeUsage: vi.fn().mockResolvedValue({
        fetchedAt: 400, stale: false, error: null,
        fiveHour: { utilization: 7, resetsAt: '2027-01-01T00:00:00Z' },
        sevenDay: { utilization: 11, resetsAt: '2027-01-07T00:00:00Z' },
      }),
      codexRateLimits: vi.fn().mockResolvedValue({
        rateLimits: {
          limitId: 'codex', planType: 'pro',
          primary: { usedPercent: 9, windowDurationMins: 10_080, resetsAt: 1_800_000_000 },
        },
      }),
    });

    expect(result.fiveHour.utilization).toBe(7);
    expect(result.claude.sevenDay.utilization).toBe(11);
    expect(result.codex.windows).toEqual([
      expect.objectContaining({ label: 'Codex 7-day', utilization: 9 }),
    ]);
    expect(store.latestProviderLimitSample('codex')).toMatchObject({
      stale: true,
      windows: [expect.objectContaining({ utilization: 9 })],
    });
  });

  it('returns each provider independently and falls back to its saved Codex sample', async () => {
    const store = new UsageStore(new DatabaseSync(':memory:'));
    store.saveProviderLimitSample('codex', {
      fetchedAt: 100, stale: false, error: null,
      windows: [{ id: 'codex:primary', label: 'Codex 5-hour', utilization: 44 }],
    });
    const result = await loadUsageLimits({
      store,
      claudeUsage: vi.fn().mockRejectedValue(Object.assign(new Error('limited'), { status: 429 })),
      codexRateLimits: vi.fn().mockRejectedValue(new Error('offline')),
    });

    expect(result.claude).toMatchObject({ stale: true, error: { status: 429 } });
    expect(result.codex).toMatchObject({
      stale: true,
      error: { message: 'offline' },
      windows: [{ utilization: 44 }],
    });
  });

  it('adds the Grok period only for a signed-in account and keeps its last sample', async () => {
    const store = new UsageStore(new DatabaseSync(':memory:'));
    const load = (grokLimits) => loadUsageLimits({
      store, now: () => 500, grokLimits,
      claudeUsage: async () => ({ fetchedAt: 1 }), codexRateLimits: async () => ({}),
    });
    expect(await load(async () => null)).not.toHaveProperty('grok');
    const end = '2027-01-01T12:37:13+00:00';
    const config = { currentPeriod: { type: 'USAGE_PERIOD_TYPE_WEEKLY', end }, isUnifiedBillingUser: true };
    const window = { id: 'grok:period', label: 'Grok 7-day', windowDurationMins: 10_080, resetsAt: end };
    expect((await load(async () => ({ plan: 'SuperGrok', config }))).grok.windows).toEqual([{ ...window, utilization: 0 }]);
    expect((await load(async () => ({ plan: 'SuperGrok', config: { ...config, creditUsagePercent: 7 } }))).grok)
      .toMatchObject({ planType: 'SuperGrok', stale: false, windows: [{ ...window, utilization: 7 }] });
    expect((await load(async () => { throw new Error('offline'); })).grok)
      .toMatchObject({ stale: true, error: { message: 'offline' }, windows: [{ utilization: 7 }] });
  });
});
