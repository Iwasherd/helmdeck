<!-- Central command palette (⌘K). Aggregates navigation, Helmdeck actions and the agent's slash
     commands. Logic lives in command-palette.js; this is the view (design .palette). -->
<script>
  import { paletteStore } from './model.svelte.js';
  import { allCommands, filterCommands, onQuery, move, runItem, closePalette } from './command-palette.js';

  // Rebuild + filter whenever the query changes (also re-reads the latest command set on open).
  const items = $derived(filterCommands(allCommands(), paletteStore.query));

  function autofocus(node) { setTimeout(() => node.focus(), 0); }

  function onKey(e) {
    if (e.key === 'ArrowDown') { e.preventDefault(); move(1, items.length); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1, items.length); }
    else if (e.key === 'Enter') { e.preventDefault(); runItem(items[paletteStore.selected]); }
    else if (e.key === 'Escape') { e.preventDefault(); closePalette(); }
  }

  // Group label shown before the first item of each group.
  const groupLabel = (i) => (i === 0 || items[i].group !== items[i - 1].group ? items[i].group : null);
</script>

{#snippet icon(name)}
  {#if name === 'i-lucide-message-square'}<span class="pi-ico-i i-lucide-message-square"></span>
  {:else if name === 'i-lucide-git-branch'}<span class="pi-ico-i i-lucide-git-branch"></span>
  {:else if name === 'i-lucide-code'}<span class="pi-ico-i i-lucide-code"></span>
  {:else if name === 'i-lucide-file'}<span class="pi-ico-i i-lucide-file"></span>
  {:else if name === 'i-lucide-search'}<span class="pi-ico-i i-lucide-search"></span>
  {:else if name === 'i-lucide-moon'}<span class="pi-ico-i i-lucide-moon"></span>
  {:else if name === 'i-lucide-sparkles'}<span class="pi-ico-i i-lucide-sparkles"></span>
  {:else if name === 'i-lucide-terminal'}<span class="pi-ico-i i-lucide-terminal"></span>
  {:else if name === 'i-lucide-x'}<span class="pi-ico-i i-lucide-x"></span>
  {:else}<span class="pi-ico-i i-lucide-arrow-right"></span>{/if}
{/snippet}

{#if paletteStore.open}
  <div class="cmdp-overlay">
    <button type="button" class="cmdp-scrim" aria-label="Close command palette" onclick={closePalette}></button>
    <div class="palette" role="dialog" aria-label="Command palette">
      <div class="palette-input">
        <span class="i-lucide-search"></span>
        <input type="text" placeholder="Type a command…" autocomplete="off"
               value={paletteStore.query} oninput={(e) => onQuery(e.currentTarget.value)} onkeydown={onKey} use:autofocus />
      </div>
      <div class="palette-list">
        {#each items as it, i (it.title + i)}
          {#if groupLabel(i)}<div class="palette-group">{groupLabel(i)}</div>{/if}
          <button type="button" class="palette-item{i === paletteStore.selected ? ' active' : ''}"
               onmousemove={() => (paletteStore.selected = i)}
               onclick={() => runItem(it)}>
            <span class="pi-ico">{@render icon(it.icon)}</span>
            {#if it.mono}
              <span class="pi-cmd">{it.title}</span>
              {#if it.sub}<span class="pi-sub">{it.sub}</span>{/if}
            {:else}
              <div class="pi-text">
                <div class="pi-title">{it.title}</div>
                {#if it.sub}<div class="pi-sub">{it.sub}</div>{/if}
              </div>
            {/if}
            {#if i === paletteStore.selected}<span class="pi-tag kbd">↵</span>{/if}
          </button>
        {/each}
        {#if !items.length}<div class="palette-empty">No commands</div>{/if}
      </div>
      <div class="palette-foot">
        <span class="hint"><span class="kbd">↑↓</span> navigate</span>
        <span class="hint"><span class="kbd">↵</span> run</span>
        <span class="hint"><span class="kbd">esc</span> close</span>
      </div>
    </div>
  </div>
{/if}
