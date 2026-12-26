import { describe, expect, it } from 'vitest';
import { cacheDiagnosis, cacheUsageStats, usageChipText, usageLimitNotice, usageLimitWindows } from './usage.js';
import { usageStore } from './model.svelte.js';

describe('usage cache diagnostics', () => {
  it('does not call missing provider cache data low reuse', () => {
    const summary = {
      input_tokens: 500_000,
      cache_read_tokens: 0,
      cache_metrics_calls: 0,
      cache_metrics_missing_calls: 4,
    };
    expect(cacheUsageStats(summary).rate).toBeNull();
    expect(cacheDiagnosis(summary)).toContain('unavailable');
  });

  it('uses only measured cache buckets and reports warm-up separately', () => {
    const summary = {
      input_tokens: 999_999,
      cache_metrics_calls: 1,
      cache_metrics_missing_calls: 3,
      cache_measured_input_tokens: 100,
      cache_measured_read_tokens: 300,
      cache_measured_creation_tokens: 100,
    };
    expect(cacheUsageStats(summary)).toMatchObject({ rate: 60, warming: true, missingCalls: 3 });
    expect(cacheDiagnosis(summary)).toContain('warming up');
  });

  it('explains that high cache reuse is healthy but not free', () => {
    const summary = {
      cache_metrics_calls: 5,
      cache_measured_input_tokens: 20,
      cache_measured_read_tokens: 980,
      cache_measured_creation_tokens: 0,
    };
    expect(cacheDiagnosis(summary)).toContain('healthy');
    expect(cacheDiagnosis(summary)).toContain('still rereads');
  });

  it('describes a stale 429 limit sample without treating token history as failed', () => {
    const notice = usageLimitNotice({
      fetchedAt: Date.parse('2026-08-17T16:00:00Z'),
      stale: true,
      error: { status: 429, retryAt: Date.parse('2026-08-17T16:10:00Z') },
    });
    expect(notice).toContain('rate-limited');
    expect(notice).toContain('saved sample');
    expect(notice).toContain('Automatic retry');
  });

  it('shows Claude and every Codex quota window with provider filters', () => {
    const status = {
      claude: {
        fiveHour: { utilization: 8 },
        sevenDay: { utilization: 17 },
      },
      codex: {
        planType: 'pro',
        windows: [
          { id: 'codex:primary', limitId: 'codex', label: 'Codex 7-day', utilization: 9 },
          { id: 'spark:primary', limitId: 'spark', label: 'Codex Spark 5-hour', utilization: 2 },
        ],
      },
    };

    expect(usageLimitWindows(status)).toHaveLength(4);
    expect(usageLimitWindows(status, 'claude').map((row) => row.label)).toEqual([
      'Claude 5-hour', 'Claude 7-day',
    ]);
    expect(usageLimitWindows(status, 'codex')).toEqual([
      expect.objectContaining({ label: 'Codex 7-day', planType: 'pro' }),
      expect.objectContaining({ label: 'Codex Spark 5-hour', planType: 'pro' }),
    ]);
  });

  it('shows the Grok window in the list and in the header chip', () => {
    usageStore.limits = {
      claude: {}, codex: { windows: [] },
      grok: { planType: 'SuperGrok', windows: [{ id: 'grok:period', label: 'Grok 7-day', windowDurationMins: 10_080, utilization: 3 }] },
    };
    expect(usageLimitWindows(usageStore.limits, 'grok')).toEqual([expect.objectContaining({ label: 'Grok 7-day', planType: 'SuperGrok' })]);
    expect(usageChipText('none', 'grok')).toBe('7d 3%');
    usageStore.limits = null;
  });

  it('reports provider-specific stale limit failures', () => {
    const notice = usageLimitNotice({
      claude: { stale: false, error: null },
      codex: { stale: true, fetchedAt: 1000, error: { message: 'offline' } },
    });
    expect(notice).toContain('Codex live limits');
    expect(notice).not.toContain('Claude live limits');
  });
});
