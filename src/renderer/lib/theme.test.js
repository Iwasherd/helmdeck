import { describe, it, expect } from 'vitest';
import { resolveTheme, nextMode, readMode, THEME_MODES, THEME_KEY, registerWidgetThemer, applyMode } from './theme.js';

describe('resolveTheme', () => {
  it('returns an explicit mode as is', () => {
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
  });
  it('auto follows the system preference', () => {
    expect(resolveTheme('auto', true)).toBe('dark');
    expect(resolveTheme('auto', false)).toBe('light');
  });
});

describe('nextMode', () => {
  it('cycles auto → light → dark → auto', () => {
    expect(nextMode('auto')).toBe('light');
    expect(nextMode('light')).toBe('dark');
    expect(nextMode('dark')).toBe('auto');
  });
  it('unknown mode → light (as after auto)', () => {
    expect(nextMode('???')).toBe(THEME_MODES[0]);
  });
});

describe('readMode', () => {
  const store = (val) => ({ getItem: (k) => (k === THEME_KEY ? val : null) });
  it('reads a valid saved mode', () => {
    expect(readMode(store('dark'))).toBe('dark');
    expect(readMode(store('light'))).toBe('light');
  });
  it('defaults to auto when missing/garbage', () => {
    expect(readMode(store(null))).toBe('auto');
    expect(readMode(store('purple'))).toBe('auto');
  });
  it('does not crash if storage throws', () => {
    expect(readMode({ getItem() { throw new Error('blocked'); } })).toBe('auto');
  });
});

describe('registerWidgetThemer', () => {
  it('applies the current resolved theme immediately on registration', () => {
    applyMode('dark');
    const seen = [];
    const off = registerWidgetThemer((r) => seen.push(r));
    expect(seen).toEqual(['dark']);
    off();
  });

  it('fans out theme changes to every registered themer', () => {
    const a = []; const b = [];
    const offA = registerWidgetThemer((r) => a.push(r));
    const offB = registerWidgetThemer((r) => b.push(r));
    a.length = 0; b.length = 0; // ignore the immediate apply on registration
    applyMode('light');
    expect(a).toEqual(['light']);
    expect(b).toEqual(['light']);
    offA(); offB();
  });

  it('stops calling a themer after unregister', () => {
    const seen = [];
    const off = registerWidgetThemer((r) => seen.push(r));
    off();
    seen.length = 0;
    applyMode('dark');
    expect(seen).toEqual([]);
  });

  it('isolates a throwing themer from the rest', () => {
    const seen = [];
    const offBad = registerWidgetThemer(() => { throw new Error('boom'); });
    const offGood = registerWidgetThemer((r) => seen.push(r));
    seen.length = 0;
    expect(() => applyMode('light')).not.toThrow();
    expect(seen).toEqual(['light']);
    offBad(); offGood();
  });

  it('ignores non-function registrations', () => {
    expect(() => registerWidgetThemer(null)()).not.toThrow();
  });
});
