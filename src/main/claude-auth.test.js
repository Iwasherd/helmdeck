import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  claudeOAuthToken, claudeTokenFromJson, claudeUsageStatus, resetClaudeUsageCacheForTests,
} from './claude-auth.js';

describe('Claude OAuth helpers', () => {
  beforeEach(() => resetClaudeUsageCacheForTests());

  it('reads the access token from Claude credentials JSON', () => {
    expect(claudeTokenFromJson('{"claudeAiOauth":{"accessToken":"token-1"}}')).toBe('token-1');
    expect(claudeTokenFromJson('broken')).toBeNull();
  });

  it('falls back to the macOS keychain when the credential file is absent', async () => {
    const token = await claudeOAuthToken({
      readCredentials: () => { throw new Error('missing'); },
      readKeychain: async () => ({ stdout: '{"claudeAiOauth":{"accessToken":"keychain-token"}}' }),
      platform: 'darwin',
    });
    expect(token).toBe('keychain-token');
  });

  it('normalizes the subscription windows returned by the OAuth usage endpoint', async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        five_hour: { utilization: 12, resets_at: '2026-08-17T12:00:00Z' },
        seven_day: { utilization: 44, resets_at: '2026-08-20T09:00:00Z' },
      }),
    });
    const status = await claudeUsageStatus({ fetchImpl, force: true, token: 'test-token' });
    expect(status.fiveHour).toMatchObject({ utilization: 12, resetsAt: '2026-08-17T12:00:00Z' });
    expect(status.sevenDay).toMatchObject({ utilization: 44, resetsAt: '2026-08-20T09:00:00Z' });
  });

  it('sends at most one limit request in 30 seconds, also for a manual refresh', async () => {
    let currentTime = 1_000;
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ five_hour: { utilization: 5 } }) });
    const refresh = () => claudeUsageStatus({ fetchImpl, force: true, token: 'test-token', now: () => currentTime });
    await refresh();
    currentTime += 29_000;
    await refresh();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    currentTime += 1_000;
    await refresh();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('keeps the last successful limit sample when Anthropic returns 429', async () => {
    let currentTime = 1_000;
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          five_hour: { utilization: 17, resets_at: '2026-08-17T16:50:00Z' },
          seven_day: { utilization: 4, resets_at: '2026-08-20T09:00:00Z' },
        }),
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 429,
        headers: { get: (name) => name.toLowerCase() === 'retry-after' ? '120' : null },
      });

    await claudeUsageStatus({ fetchImpl, force: true, token: 'test-token', now: () => currentTime });
    currentTime += 61_000;
    const stale = await claudeUsageStatus({ fetchImpl, force: true, token: 'test-token', now: () => currentTime });
    expect(stale).toMatchObject({
      stale: true,
      fiveHour: { utilization: 17 },
      sevenDay: { utilization: 4 },
      error: { status: 429, retryAt: currentTime + 120_000 },
    });

    currentTime += 30_000;
    const blocked = await claudeUsageStatus({ fetchImpl, force: true, token: 'test-token', now: () => currentTime });
    expect(blocked).toMatchObject({ stale: true, fiveHour: { utilization: 17 }, error: { status: 429 } });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});
