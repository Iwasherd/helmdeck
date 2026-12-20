<!-- Autocomplete menu for slash commands (Stage 9). Reads slashMenuStore; app.js drives
     keyboard navigation (sel) and population (items/pos). Renders #slash-menu
     (position:fixed from CSS); a mouse click -> onChoose(i). -->
<script>
  import { slashMenuStore } from './model.svelte.js';
  let { onChoose = () => {} } = $props();
  let menu = $state();
  // Keep the selected item in view during arrow-key navigation.
  $effect(() => {
    const i = slashMenuStore.sel;
    const el = slashMenuStore.open && menu ? menu.children[i] : null;
    if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
  });
</script>

{#if slashMenuStore.open}
  <div id="slash-menu" bind:this={menu}
       style="left:{slashMenuStore.pos.left}px;width:{slashMenuStore.pos.width}px;bottom:{slashMenuStore.pos.bottom}px;top:auto">
    {#each slashMenuStore.items as it, i (i)}
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div class="slash-item{i === slashMenuStore.sel ? ' sel' : ''}"
           onmousedown={(e) => { e.preventDefault(); onChoose(i); }}>
        <span class="slash-name">{it.name}</span>
        <span class="slash-desc">{it.desc || ''}</span>
        <span class="slash-tag">{it.tag}</span>
      </div>
    {/each}
  </div>
{/if}
