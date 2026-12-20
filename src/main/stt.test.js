import { describe, expect, it, vi } from 'vitest';
import { isLocalSttUrl, normalizeSttBaseUrl } from './stt.js';

describe('STT endpoint', () => {
  it('defaults to the local service and trims trailing slashes', () => {
    expect(normalizeSttBaseUrl()).toBe('http://localhost:8001');
    expect(normalizeSttBaseUrl('http://192.168.0.16:8001///')).toBe('http://192.168.0.16:8001');
  });

  it('distinguishes local Docker from a remote LAN service', () => {
    expect(isLocalSttUrl('http://localhost:8001')).toBe(true);
    expect(isLocalSttUrl('http://127.0.0.1:8001')).toBe(true);
    expect(isLocalSttUrl('http://192.168.0.16:8001')).toBe(false);
  });
});

describe('createIdleStop', () => {
  it('fires once after the idle period and restarts on activity', async () => {
    const { createIdleStop } = await import('./stt.js');
    vi.useFakeTimers();
    try {
      const onIdle = vi.fn();
      const idle = createIdleStop({ idleMs: 1000, onIdle });
      idle.touch();
      vi.advanceTimersByTime(900);
      idle.touch();
      vi.advanceTimersByTime(900);
      expect(onIdle).not.toHaveBeenCalled();
      vi.advanceTimersByTime(100);
      expect(onIdle).toHaveBeenCalledTimes(1);
      expect(idle.deadline()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does nothing after cancel', async () => {
    const { createIdleStop } = await import('./stt.js');
    vi.useFakeTimers();
    try {
      const onIdle = vi.fn();
      const idle = createIdleStop({ idleMs: 1000, onIdle });
      idle.touch();
      idle.cancel();
      vi.advanceTimersByTime(5000);
      expect(onIdle).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('sttTargetLanguage', () => {
  it('keeps supported languages so the service skips translation', async () => {
    const { sttTargetLanguage } = await import('./stt.js');
    expect(sttTargetLanguage('ru')).toBe('ru');
    expect(sttTargetLanguage('en')).toBe('en');
  });

  it('falls back to Russian for auto-detect and other languages', async () => {
    const { sttTargetLanguage } = await import('./stt.js');
    expect(sttTargetLanguage('')).toBe('ru');
    expect(sttTargetLanguage('de')).toBe('ru');
  });
});
