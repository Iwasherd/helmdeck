<!-- Theme toggle: cycles Auto -> Light -> Dark. The icon reflects the current mode
     (monitor/sun/moon). Source of truth is themeStore; applying it is applyMode. -->
<script>
  import { themeStore } from '../../lib/uiStore.svelte.js';
  import { applyMode, nextMode } from '../../lib/theme.js';

  const icon = $derived(
    themeStore.mode === 'light' ? 'i-lucide-sun'
      : themeStore.mode === 'dark' ? 'i-lucide-moon'
        : 'i-lucide-monitor',
  );
  const label = $derived(
    themeStore.mode === 'light' ? 'Light' : themeStore.mode === 'dark' ? 'Dark' : 'Auto',
  );
</script>

<button class="icon-btn" title={`Theme: ${label} — click to switch`}
        aria-label="Switch theme"
        onclick={() => applyMode(nextMode(themeStore.mode))}>
  <span class={icon} aria-hidden="true"></span>
</button>
