import { describe, expect, it } from 'vitest';
import {
  macAreaCaptureArgs,
  macDisplayNumber,
  macScreenCaptureArgs,
  nativeCaptureCanceled,
} from './screenshot.js';

describe('macOS screenshot backend', () => {
  const displays = [{ id: 22 }, { id: 11 }, { id: 33 }];

  it('maps the primary display to macOS display 1', () => {
    expect(macDisplayNumber(displays, 11)).toBe(1);
    expect(macDisplayNumber(displays, 11, 22)).toBe(2);
    expect(macDisplayNumber(displays, 11, 33)).toBe(3);
  });

  it('falls back to the primary display for an unknown id', () => {
    expect(macDisplayNumber(displays, 11, 999)).toBe(1);
    expect(macDisplayNumber([], null, null)).toBe(1);
  });

  it('builds native full-screen and selection arguments', () => {
    expect(macScreenCaptureArgs(2, '/tmp/shot.png')).toEqual(['-x', '-T0', '-D2', '/tmp/shot.png']);
    expect(macAreaCaptureArgs('/tmp/shot.png')).toEqual(['-i', '-s', '-x', '-o', '/tmp/shot.png']);
  });

  it('distinguishes an Esc cancellation from a reported capture failure', () => {
    expect(nativeCaptureCanceled({ code: 1, stdout: '', stderr: '' }, false)).toBe(true);
    expect(nativeCaptureCanceled({ code: 1, stderr: 'permission denied' }, false)).toBe(false);
    expect(nativeCaptureCanceled(null, false)).toBe(true);
    expect(nativeCaptureCanceled({ code: 1 }, true)).toBe(false);
  });
});
