import { describe, it, expect } from 'vitest';
import { parseRGB, textOn, mixColor } from './color.js';

describe('parseRGB', () => {
  it('parses hex', () => expect(parseRGB('#ff8040')).toEqual([255, 128, 64]));
  it('parses rgb()', () => expect(parseRGB('rgb(10, 20, 30)')).toEqual([10, 20, 30]));
  it('falls back for unknown', () => expect(parseRGB('weird')).toEqual([40, 40, 40]));
});

describe('textOn', () => {
  it('dark text on light bg', () => expect(textOn('#ffffff')).toBe('#14130f'));
  it('light text on dark bg', () => expect(textOn('#000000')).toBe('#f0eee6'));
});

describe('mixColor', () => {
  it('returns endpoints at t=0 and t=1', () => {
    expect(mixColor('#d06c5d', '#7fb069', 0)).toBe('rgb(208,108,93)');
    expect(mixColor('#d06c5d', '#7fb069', 1)).toBe('rgb(127,176,105)');
  });
  it('midpoint blends', () => {
    expect(mixColor('#000000', '#ffffff', 0.5)).toBe('rgb(128,128,128)');
  });
  it('clamps t out of range', () => {
    expect(mixColor('#000000', '#ffffff', 2)).toBe('rgb(255,255,255)');
    expect(mixColor('#000000', '#ffffff', -1)).toBe('rgb(0,0,0)');
  });
});
