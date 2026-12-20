<!-- Autocomplete menu for @-mentions of files/KB (Stage 9). Reads mentionMenuStore;
     app.js drives navigation (sel) and population (items/pos, asynchronously). Renders
     #mention-menu (position:fixed from CSS); a mouse click -> onChoose(i). -->
<script>
  import { mentionMenuStore } from './model.svelte.js';
  let { onChoose = () => {} } = $props();
  let menu = $state();
  $effect(() => {
    const i = mentionMenuStore.sel;
    const el = mentionMenuStore.open && menu ? menu.children[i] : null;
    if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
  });
</script>

{#if mentionMenuStore.open}
  <div id="mention-menu" bind:this={menu}
       style="left:{mentionMenuStore.pos.left}px;width:{mentionMenuStore.pos.width}px;bottom:{mentionMenuStore.pos.bottom}px;top:auto">
    {#each mentionMenuStore.items as it, i (i)}
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div class="mention-item{i === mentionMenuStore.sel ? ' sel' : ''}"
           onmousedown={(e) => { e.preventDefault(); onChoose(i); }}>
        <span class="mention-name">{it.name}</span>
        <span class="mention-dir">{it.dir}</span>
      </div>
    {/each}
  </div>
{/if}
