import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createConnectionWatchdog } from './connection-watchdog.js';

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(0); });
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

function setup() {
  const state = { ready: true, visible: true };
  const probe = vi.fn().mockResolvedValue();
  const reconnect = vi.fn();
  const watchdog = createConnectionWatchdog({
    isReady: () => state.ready, isVisible: () => state.visible, probe, reconnect,
  });
  watchdog.start();
  return { state, probe, reconnect, watchdog };
}

describe('mobile connection watchdog', () => {
  it('probes Helmdeck and replaces an open socket when Helmdeck does not answer', async () => {
    const { probe, reconnect } = setup();
    await vi.advanceTimersByTimeAsync(20000);
    expect(probe).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(40000);
    expect(reconnect).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60000);
    expect(reconnect).toHaveBeenCalledTimes(1);
  });

  it('keeps a responsive desktop connection alive', async () => {
    const { probe, reconnect, watchdog } = setup();
    probe.mockImplementation(() => watchdog.touch());
    await vi.advanceTimersByTimeAsync(180000);
    expect(probe).toHaveBeenCalledTimes(9);
    expect(reconnect).not.toHaveBeenCalled();
  });

  it('reconnects immediately on wake after a long background suspension', async () => {
    const { state, probe, reconnect, watchdog } = setup();
    state.visible = false;
    await vi.advanceTimersByTimeAsync(300000);
    expect(probe).not.toHaveBeenCalled();
    expect(reconnect).not.toHaveBeenCalled();
    state.visible = true;
    watchdog.wake();
    expect(reconnect).toHaveBeenCalledTimes(1);
  });

  it('probes immediately after a short suspension', async () => {
    const { state, probe, reconnect, watchdog } = setup();
    state.visible = false;
    await vi.advanceTimersByTimeAsync(5000);
    state.visible = true;
    watchdog.wake();
    await Promise.resolve();
    expect(probe).toHaveBeenCalledTimes(1);
    expect(reconnect).not.toHaveBeenCalled();
  });

  it('replaces a connection stuck opening or waiting for desktop authentication', async () => {
    const { state, probe, reconnect } = setup();
    state.ready = false;
    await vi.advanceTimersByTimeAsync(20000);
    expect(reconnect).toHaveBeenCalledTimes(1);
    expect(probe).not.toHaveBeenCalled();
  });

  it('stops checking after disconnect', async () => {
    const { probe, reconnect, watchdog } = setup();
    watchdog.stop();
    await vi.advanceTimersByTimeAsync(120000);
    watchdog.wake();
    expect(probe).not.toHaveBeenCalled();
    expect(reconnect).not.toHaveBeenCalled();
  });
});
