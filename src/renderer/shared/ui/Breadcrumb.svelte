<!-- Clickable path breadcrumbs. props: path, onNavigate(path). -->
<script>
  import { breadcrumbs } from '../lib/path-nav.js';
  let { path = '/', onNavigate = () => {} } = $props();
  let crumbs = $derived(breadcrumbs(path));
</script>

<div class="flex flex-wrap items-center gap-0.5 text-[12px] text-fg-dim">
  {#each crumbs as c, i (c.path)}
    {#if i > 0}<span class="text-fg-muted">/</span>{/if}
    <button class="rounded px-1 py-0.5 hover:bg-surface-hover hover:text-fg" onclick={() => onNavigate(c.path)}>{c.label}</button>
  {/each}
</div>
