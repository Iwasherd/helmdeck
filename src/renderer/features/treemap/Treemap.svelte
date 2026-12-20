<!-- Treemap/heatmap modal. Adaptive: recomputes squarify against the real canvas size
     (bind:clientWidth/Height). Keeps ids for global CSS. Driven by treemapStore;
     openTreemap/closeTreemap (treemap.js) write the store. -->
<script>
  import { treemapStore } from './model.svelte.js';
  import { squarify } from '../../lib/treemap.js';
  import { textOn } from '../../lib/color.js';

  let cw = $state(0);
  let ch = $state(0);

  const cells = $derived.by(() => {
    if (!treemapStore.open || !cw || !ch) return [];
    const data = treemapStore.items.filter((it) => it.value > 0).sort((a, b) => b.value - a.value);
    return squarify(data, 0, 0, cw, ch);
  });

  function clickCell(c) {
    if (treemapStore.onClick && c.path) treemapStore.onClick(c);
  }
</script>

<svelte:window onkeydown={(e) => treemapStore.open && e.key === 'Escape' && (treemapStore.open = false)} />

{#if treemapStore.open}
  <div id="treemap-modal">
    <div id="treemap-bar">
      <span id="treemap-title">{treemapStore.title}</span>
      <span id="treemap-legend">{@html treemapStore.legend}</span>
      <button id="treemap-close" title="Close (Esc)" onclick={() => (treemapStore.open = false)}>✕</button>
    </div>
    <div id="treemap-canvas" bind:clientWidth={cw} bind:clientHeight={ch}>
      {#if !cells.length}
        <div class="dg-loading">Nothing to show.</div>
      {:else}
        {#each cells as c (c.label + c.x + c.y)}
          {@const big = c.w > 54 && c.h > 24}
          <!-- svelte-ignore a11y_click_events_have_key_events -->
          <!-- svelte-ignore a11y_no_static_element_interactions -->
          <div class="tm-cell" title={c.tip || c.label}
               style="left:{c.x}px; top:{c.y}px; width:{Math.max(0, c.w - 2)}px; height:{Math.max(0, c.h - 2)}px; background:{c.color || 'var(--bg-card)'}; color:{textOn(c.color || '#2a2922')}; cursor:{treemapStore.onClick && c.path ? 'pointer' : 'default'}"
               onclick={() => clickCell(c)}>
            {#if big}
              <span class="tm-label">{c.label}</span>
              {#if c.note}<span class="tm-note">{c.note}</span>{/if}
            {/if}
          </div>
        {/each}
      {/if}
    </div>
  </div>
{/if}
