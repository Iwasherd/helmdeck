import { describe, it, expect } from 'vitest';
import { squarify } from './treemap.js';

describe('squarify', () => {
  it('returns empty for degenerate / empty input', () => {
    expect(squarify([], 0, 0, 100, 100)).toEqual([]);
    expect(squarify([{ value: 1 }], 0, 0, 0, 100)).toEqual([]);
    expect(squarify([{ value: 0 }], 0, 0, 100, 100)).toEqual([]);
  });

  it('lays out one cell filling the whole rect', () => {
    const [cell] = squarify([{ value: 10, name: 'a' }], 0, 0, 100, 50);
    expect(cell.name).toBe('a');
    expect(cell.x).toBe(0);
    expect(cell.y).toBe(0);
    expect(cell.w).toBeCloseTo(100, 5);
    expect(cell.h).toBeCloseTo(50, 5);
  });

  it('conserves total area and keeps cells within bounds', () => {
    const data = [{ value: 6 }, { value: 6 }, { value: 4 }, { value: 3 }, { value: 1 }];
    const W = 200, H = 120;
    const cells = squarify(data, 0, 0, W, H);
    expect(cells).toHaveLength(5);
    const area = cells.reduce((s, c) => s + c.w * c.h, 0);
    expect(area).toBeCloseTo(W * H, 2);
    for (const c of cells) {
      expect(c.x).toBeGreaterThanOrEqual(-1e-6);
      expect(c.y).toBeGreaterThanOrEqual(-1e-6);
      expect(c.x + c.w).toBeLessThanOrEqual(W + 1e-6);
      expect(c.y + c.h).toBeLessThanOrEqual(H + 1e-6);
    }
  });

  it('preserves item metadata', () => {
    const cells = squarify([{ value: 1, id: 'x', extra: 42 }], 0, 0, 10, 10);
    expect(cells[0].id).toBe('x');
    expect(cells[0].extra).toBe(42);
  });
});
