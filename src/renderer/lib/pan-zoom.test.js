import { describe, it, expect } from 'vitest';
import { clampScale, zoomAt, centerOffset, fitOffset } from './pan-zoom.js';

describe('clampScale', () => {
  it('clamps to [0.2, 6]', () => {
    expect(clampScale(0.05)).toBe(0.2);
    expect(clampScale(10)).toBe(6);
    expect(clampScale(1.5)).toBe(1.5);
  });
});

describe('zoomAt', () => {
  it('keeps the point under the cursor fixed', () => {
    const start = { scale: 1, tx: 0, ty: 0 };
    const cx = 300, cy = 200;
    const next = zoomAt(start, 2, cx, cy);
    // the on-screen position of the content point under the cursor does not change
    const screenBefore = { x: (cx - start.tx), y: (cy - start.ty) }; // scale 1
    const contentPt = { x: (cx - start.tx) / start.scale, y: (cy - start.ty) / start.scale };
    const screenAfter = { x: contentPt.x * next.scale + next.tx, y: contentPt.y * next.scale + next.ty };
    expect(screenAfter.x).toBeCloseTo(cx, 6);
    expect(screenAfter.y).toBeCloseTo(cy, 6);
    expect(next.scale).toBe(2);
  });

  it('respects clamp bounds', () => {
    expect(zoomAt({ scale: 5, tx: 0, ty: 0 }, 100, 0, 0).scale).toBe(6);
    expect(zoomAt({ scale: 0.3, tx: 0, ty: 0 }, 0.01, 0, 0).scale).toBe(0.2);
  });
});

describe('centerOffset', () => {
  it('centers content smaller than the stage', () => {
    expect(centerOffset(800, 600, 400, 200)).toEqual({ scale: 1, tx: 200, ty: 200 });
  });
  it('pins oversized content to origin', () => {
    expect(centerOffset(400, 300, 900, 700)).toEqual({ scale: 1, tx: 0, ty: 0 });
  });
});

describe('fitOffset', () => {
  it('scales a small diagram up to fill the stage, capped at max, and centers it', () => {
    expect(fitOffset(1000, 800, 200, 160)).toEqual({ scale: 4, tx: 100, ty: 80 });
  });
  it('scales an oversized diagram down to fit within the stage', () => {
    const off = fitOffset(400, 300, 900, 700);
    expect(off.scale).toBeCloseTo(0.36, 6);
    expect(off.tx).toBeCloseTo(38, 6);
    expect(off.ty).toBeCloseTo(24, 6);
  });
  it('is a no-op when sizes are unknown', () => {
    expect(fitOffset(0, 0, 100, 100)).toEqual({ scale: 1, tx: 0, ty: 0 });
    expect(fitOffset(800, 600, 0, 0)).toEqual({ scale: 1, tx: 0, ty: 0 });
  });
});
