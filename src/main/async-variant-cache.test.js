import { describe, expect, it, vi } from 'vitest';
import { AsyncVariantCache } from './async-variant-cache.js';

const arrays = () => new AsyncVariantCache({
  ttlMs: 2_000,
  normalize: (value) => Array.isArray(value) ? value : [],
});

describe('AsyncVariantCache', () => {
  it('preserves a synchronously resolved loader result', async () => {
    const result = await arrays().get(false, () => [{ id: 1 }]);
    expect(result).toEqual({ value: [{ id: 1 }], source: 'loaded' });
  });

  it('normalizes a null loader result instead of leaking it to length consumers', async () => {
    const result = await arrays().get(false, () => null);
    expect(result.value).toEqual([]);
  });

  it('joins requests for one variant but keeps variants independent', async () => {
    let release;
    const pending = new Promise((resolve) => { release = resolve; });
    const loader = vi.fn(() => pending);
    const cache = arrays();
    const first = cache.get(false, loader);
    const joined = cache.get(false, loader);
    const previews = cache.get(true, () => [{ id: 'preview' }]);
    release([{ id: 'plain' }]);

    expect((await first).source).toBe('loaded');
    expect(await joined).toEqual({ value: [{ id: 'plain' }], source: 'joined' });
    expect(await previews).toEqual({ value: [{ id: 'preview' }], source: 'loaded' });
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it('returns a fresh result from the short-lived cache', async () => {
    const loader = vi.fn(() => [1]);
    const cache = arrays();
    await cache.get(false, loader);
    expect(await cache.get(false, loader)).toEqual({ value: [1], source: 'cache' });
    expect(loader).toHaveBeenCalledTimes(1);
  });
});
