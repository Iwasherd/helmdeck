// Theme home (shared): the stable import surface for theming. The implementation
// currently lives in lib/theme.js (pure helpers are unit-tested there); the rest of
// the app should import from here. registerWidgetThemer is the widget re-skin fan-out:
// each JS widget that can't read CSS vars (Monaco/xterm/mermaid/hljs/…) registers its
// own re-skinner and unregisters on destroy.
export {
  THEME_KEY, THEME_MODES,
  resolveTheme, nextMode, readMode,
  applyMode, initTheme, registerWidgetThemer,
} from '../../lib/theme.js';
