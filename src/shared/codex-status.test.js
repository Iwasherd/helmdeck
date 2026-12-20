import { describe, expect, it } from 'vitest';
import { formatCodexStatus } from './codex-status.js';

describe('formatCodexStatus', () => {
  it('formats Codex chat, context and every account limit bucket', () => {
    const text = formatCodexStatus({
      threadId: 'thread-1',
      model: 'gpt-5.6',
      tokenUsage: { last: { totalTokens: 12_000 }, modelContextWindow: 258_400 },
      rateLimits: {
        rateLimitsByLimitId: {
          codex: {
            limitId: 'codex', planType: 'pro',
            primary: { usedPercent: 14, windowDurationMins: 10080, resetsAt: 1_800_000_000 },
          },
          spark: {
            limitId: 'spark', limitName: 'Codex Spark',
            primary: { usedPercent: 0, windowDurationMins: 10080, resetsAt: 1_800_100_000 },
          },
        },
        rateLimitResetCredits: { availableCount: 3 },
      },
    }, 'en-GB');

    expect(text).toContain('Chat: thread-1');
    expect(text).toContain('Context: 12K used / 258.4K window');
    expect(text).toContain('Plan: Pro');
    expect(text).toContain('Codex: 14% used · 86% remaining · 1w window');
    expect(text).toContain('Codex Spark: 0% used · 100% remaining · 1w window');
    expect(text).toContain('Full limit resets available: 3');
  });
});
