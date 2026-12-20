import { describe, it, expect, vi, afterEach } from 'vitest';
import { createLatestEffectQueue } from './effects.js';

afterEach(() => {
  vi.useRealTimers();
});

describe('createLatestEffectQueue', () => {
  it('cancels pending effects from older generations', async () => {
    vi.useFakeTimers();
    const queue = createLatestEffectQueue('test');
    const calls = [];

    const first = queue.restart();
    queue.schedule(first, 50, () => calls.push('old'), 'old');

    const second = queue.restart();
    queue.schedule(second, 50, () => calls.push('new'), 'new');

    await vi.advanceTimersByTimeAsync(60);
    expect(calls).toEqual(['new']);
  });

  it('lets an effect check whether it is still current', async () => {
    vi.useFakeTimers();
    const queue = createLatestEffectQueue('test');
    const calls = [];

    const first = queue.restart();
    queue.schedule(first, 0, async ({ isCurrent }) => {
      calls.push(isCurrent());
      queue.restart();
      calls.push(isCurrent());
    }, 'check');

    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toEqual([true, false]);
  });
});
