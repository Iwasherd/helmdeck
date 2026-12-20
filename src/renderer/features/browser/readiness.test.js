import { afterEach, describe, expect, it, vi } from 'vitest';
import { waitForWebview } from './readiness.js';

afterEach(() => vi.useRealTimers());

function guest() {
  const view = new EventTarget();
  view.getURL = vi.fn(() => { throw new Error('The WebView must be attached to the DOM'); });
  return view;
}

describe('webview attachment', () => {
  it('waits for dom-ready before resolving concurrent browser operations', async () => {
    const view = guest();
    const first = waitForWebview(view);
    const second = waitForWebview(view);
    expect(second).toBe(first);
    const resolved = vi.fn();
    first.then(resolved);
    await Promise.resolve();
    expect(resolved).not.toHaveBeenCalled();
    view.dispatchEvent(new Event('dom-ready'));
    await expect(first).resolves.toBe(view);
    await expect(waitForWebview(view)).resolves.toBe(view);
  });

  it('allows a view that was already attached before the adapter ran', async () => {
    const view = guest();
    view.getURL.mockReturnValue('about:blank');
    await expect(waitForWebview(view)).resolves.toBe(view);
  });

  it('rejects a guest that never attaches and permits a subsequent retry', async () => {
    vi.useFakeTimers();
    const view = guest();
    const pending = waitForWebview(view);
    const rejected = expect(pending).rejects.toThrow('did not become ready');
    await vi.advanceTimersByTimeAsync(10000);
    await rejected;
    const retry = waitForWebview(view);
    view.dispatchEvent(new Event('dom-ready'));
    await expect(retry).resolves.toBe(view);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('cleans up waiting operations when the guest is destroyed', async () => {
    vi.useFakeTimers();
    const view = guest();
    const pending = waitForWebview(view);
    const rejected = expect(pending).rejects.toThrow('was closed');
    view.dispatchEvent(new Event('destroyed'));
    await rejected;
    expect(vi.getTimerCount()).toBe(0);
  });
});
