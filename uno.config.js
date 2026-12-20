import { defineConfig } from 'unocss';
import presetUno from '@unocss/preset-uno';
import presetIcons from '@unocss/preset-icons';

// helmdeck design system. Colors/radii/shadows/fonts are bound to CSS variables from
// theme.css -> utilities compile to var(--...), so a theme switch (data-theme on <html>)
// is instant, without a rebuild. Icons are Lucide via presetIcons (offline, @iconify-json/lucide):
// mono masks on currentColor -> they automatically follow the text color and theme.
export default defineConfig({
  blocklist: [
    // Uno's extractor can read JS decrement syntax (`i--`) as icon class `i--`.
    /^i--$/,
  ],
  // By default UnoCSS scans .svelte/.html but NOT .js, while app.js builds the DOM
  // imperatively and sets classes (including dynamic i-lucide-*). Enable .js/.ts.
  content: {
    pipeline: {
      include: [/\.(vue|svelte|[jt]sx?|mdx?|astro|html)($|\?)/],
    },
  },
  presets: [
    presetUno({
      dark: { dark: '[data-theme="dark"]', light: '[data-theme="light"]' },
    }),
    presetIcons({
      scale: 1.15,
      warn: true,
      extraProperties: { display: 'inline-block', 'vertical-align': 'middle' },
    }),
  ],
  theme: {
    colors: {
      base: 'var(--bg)',
      sunken: 'var(--bg-sunken)',
      elevated: 'var(--bg-elevated)',
      surface: { DEFAULT: 'var(--surface)', hover: 'var(--surface-hover)' },
      line: { DEFAULT: 'var(--border)', strong: 'var(--border-strong)' },
      fg: { DEFAULT: 'var(--text)', dim: 'var(--text-dim)', muted: 'var(--text-muted)' },
      accent: {
        DEFAULT: 'var(--accent)',
        hover: 'var(--accent-hover)',
        subtle: 'var(--accent-subtle)',
        contrast: 'var(--accent-contrast)',
      },
      success: 'var(--success)',
      danger: 'var(--danger)',
      warning: 'var(--warning)',
      info: 'var(--info)',
    },
    borderRadius: {
      xs: 'var(--radius-xs)',
      sm: 'var(--radius-sm)',
      DEFAULT: 'var(--radius-md)',
      md: 'var(--radius-md)',
      lg: 'var(--radius-lg)',
      xl: 'var(--radius-xl)',
    },
    fontFamily: {
      sans: 'var(--font-sans)',
      mono: 'var(--font-mono)',
    },
    boxShadow: {
      sm: 'var(--shadow-sm)',
      DEFAULT: 'var(--shadow-md)',
      md: 'var(--shadow-md)',
      lg: 'var(--shadow-lg)',
    },
    zIndex: {
      panel: 'var(--z-panel)',
      menu: 'var(--z-menu)',
      modal: 'var(--z-modal)',
      toast: 'var(--z-toast)',
    },
  },
  shortcuts: [
    // Base of interactive elements, extended in redesign stages 2-3.
    ['btn', 'inline-flex items-center justify-center gap-1.5 px-3 h-8 rounded-md border border-line bg-surface text-fg text-[13px] cursor-pointer transition-colors duration-150 hover:border-accent hover:bg-surface-hover disabled:opacity-50 disabled:cursor-not-allowed'],
    ['btn-primary', 'btn border-accent bg-accent text-accent-contrast hover:bg-accent-hover hover:border-accent-hover'],
    ['icon-btn', 'inline-flex items-center justify-center w-8 h-8 rounded-md border border-line bg-surface text-fg-dim cursor-pointer transition-colors duration-150 hover:text-fg hover:border-accent hover:bg-surface-hover'],
    ['card', 'rounded-lg border border-line bg-surface shadow-sm'],
  ],
  safelist: [
    // Theme toggle icons (and a stub for dynamic i-lucide-* from app.js).
    'i-lucide-sun', 'i-lucide-moon', 'i-lucide-monitor',
  ],
});
