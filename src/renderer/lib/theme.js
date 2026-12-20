// Theme: mode (auto/light/dark) → effective theme (light/dark) on <html data-theme>.
// Pure functions (resolveTheme/nextMode/readMode) are covered by tests; applyMode/initTheme
// touch the DOM + store + recoloring of JS widgets (Monaco/xterm/… wired in at stage 5).
import { themeStore } from './uiStore.svelte.js';

export const THEME_KEY = 'deck.theme';
export const THEME_MODES = ['auto', 'light', 'dark'];

// Effective theme from the mode and the system preference (pure).
export function resolveTheme(mode, systemDark) {
  if (mode === 'light' || mode === 'dark') return mode;
  return systemDark ? 'dark' : 'light';
}

// Next mode in a cycle: auto → light → dark → auto (pure).
export function nextMode(mode) {
  const i = THEME_MODES.indexOf(mode);
  return THEME_MODES[(i + 1) % THEME_MODES.length];
}

// Safely read the saved mode (pure; storage is injected in tests).
export function readMode(storage) {
  try {
    const s = storage || globalThis.localStorage;
    const m = s && s.getItem(THEME_KEY);
    return THEME_MODES.includes(m) ? m : 'auto';
  } catch {
    return 'auto';
  }
}

// Re-skinners for JS widgets that can't read CSS vars (Monaco/xterm/mermaid/hljs/…).
// Each widget registers its own; applyMode fans out to all of them on theme change.
const widgetThemers = new Set();

// Register a widget re-skinner. Applies the current resolved theme immediately (so a
// widget created after the last theme change is themed at once) and returns an
// unregister fn (call it on the widget's destroy).
export function registerWidgetThemer(fn) {
  if (typeof fn !== 'function') return () => {};
  widgetThemers.add(fn);
  try { fn(themeStore.resolved); } catch { /* ignore */ }
  return () => widgetThemers.delete(fn);
}

function fanOutWidgetThemes(resolved) {
  for (const fn of widgetThemers) {
    try { fn(resolved); } catch { /* ignore */ }
  }
}

function systemPrefersDark() {
  return !!(globalThis.matchMedia && globalThis.matchMedia('(prefers-color-scheme: dark)').matches);
}

// Apply the mode: set data-theme, update store/persist, recolor widgets.
export function applyMode(mode) {
  const resolved = resolveTheme(mode, systemPrefersDark());
  if (typeof document !== 'undefined') document.documentElement.dataset.theme = resolved;
  themeStore.mode = mode;
  themeStore.resolved = resolved;
  try {
    localStorage.setItem(THEME_KEY, mode);
  } catch {
    /* ignore */
  }
  fanOutWidgetThemes(resolved);
  return resolved;
}

// Startup: subscribe to the system theme (for auto mode) + apply the saved mode.
export function initTheme() {
  const mql = globalThis.matchMedia && globalThis.matchMedia('(prefers-color-scheme: dark)');
  if (mql && mql.addEventListener) {
    mql.addEventListener('change', () => {
      if (themeStore.mode === 'auto') applyMode('auto');
    });
  }
  applyMode(readMode());
}
