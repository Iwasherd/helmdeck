<!-- Singleton context menu / anchored dropdown (design .menu). Mounted once inside .deck-shell
     so the design tokens resolve. Drives both right-click menus and promptMenu() dropdowns. -->
<script>
  import { ctxMenuStore as st, hideContextMenu, pickItem } from './context-menu.svelte.js';

  // Clamp into the viewport once the element is measured.
  function place(node) {
    queueMicrotask(() => {
      const m = node.getBoundingClientRect();
      node.style.left = `${Math.max(8, Math.min(st.x, window.innerWidth - m.width - 8))}px`;
      node.style.top = `${Math.min(st.y, window.innerHeight - m.height - 8)}px`;
    });
  }
</script>

{#snippet menuIcon(icon)}
  {#if icon === 'i-lucide-pencil'}<span class="mi-ico i i-lucide-pencil" aria-hidden="true"></span>
  {:else if icon === 'i-lucide-git-branch-plus'}<span class="mi-ico i i-lucide-git-branch-plus" aria-hidden="true"></span>
  {:else if icon === 'i-lucide-file-x-2'}<span class="mi-ico i i-lucide-file-x-2" aria-hidden="true"></span>
  {:else if icon === 'i-lucide-folder-symlink'}<span class="mi-ico i i-lucide-folder-symlink" aria-hidden="true"></span>
  {:else if icon === 'i-lucide-trash-2'}<span class="mi-ico i i-lucide-trash-2" aria-hidden="true"></span>
  {:else if icon === 'i-lucide-list-x'}<span class="mi-ico i i-lucide-list-x" aria-hidden="true"></span>
  {:else if icon === 'i-lucide-folder-tree'}<span class="mi-ico i i-lucide-folder-tree" aria-hidden="true"></span>
  {:else if icon === 'i-lucide-arrow-up-from-line'}<span class="mi-ico i i-lucide-arrow-up-from-line" aria-hidden="true"></span>
  {:else if icon === 'i-lucide-x'}<span class="mi-ico i i-lucide-x" aria-hidden="true"></span>
  {:else if icon === 'i-lucide-triangle-alert'}<span class="mi-ico i i-lucide-triangle-alert" aria-hidden="true"></span>
  {:else if icon === 'i-lucide-git-branch'}<span class="mi-ico i i-lucide-git-branch" aria-hidden="true"></span>
  {:else if icon === 'i-lucide-rotate-ccw'}<span class="mi-ico i i-lucide-rotate-ccw" aria-hidden="true"></span>
  {:else if icon === 'i-lucide-file-text'}<span class="mi-ico i i-lucide-file-text" aria-hidden="true"></span>
  {:else if icon === 'i-lucide-file-plus'}<span class="mi-ico i i-lucide-file-plus" aria-hidden="true"></span>
  {:else if icon === 'i-lucide-folder-plus'}<span class="mi-ico i i-lucide-folder-plus" aria-hidden="true"></span>
  {:else if icon === 'i-lucide-file-code'}<span class="mi-ico i i-lucide-file-code" aria-hidden="true"></span>
  {:else if icon === 'i-lucide-message-square'}<span class="mi-ico i i-lucide-message-square" aria-hidden="true"></span>
  {:else if icon === 'i-lucide-code'}<span class="mi-ico i i-lucide-code" aria-hidden="true"></span>
  {:else if icon === 'i-lucide-file'}<span class="mi-ico i i-lucide-file" aria-hidden="true"></span>
  {:else if icon === 'i-lucide-folder-open'}<span class="mi-ico i i-lucide-folder-open" aria-hidden="true"></span>
  {:else if icon === 'i-lucide-globe'}<span class="mi-ico i i-lucide-globe" aria-hidden="true"></span>
  {:else if icon === 'i-lucide-external-link'}<span class="mi-ico i i-lucide-external-link" aria-hidden="true"></span>
  {:else if icon === 'i-lucide-copy'}<span class="mi-ico i i-lucide-copy" aria-hidden="true"></span>
  {:else if icon === 'i-lucide-monitor'}<span class="mi-ico i i-lucide-monitor" aria-hidden="true"></span>
  {:else if icon === 'i-lucide-scan-line'}<span class="mi-ico i i-lucide-scan-line" aria-hidden="true"></span>
  {:else if icon === 'i-lucide-search'}<span class="mi-ico i i-lucide-search" aria-hidden="true"></span>
  {:else if icon === 'i-lucide-moon'}<span class="mi-ico i i-lucide-moon" aria-hidden="true"></span>
  {:else if icon === 'i-lucide-sparkles'}<span class="mi-ico i i-lucide-sparkles" aria-hidden="true"></span>
  {:else if icon === 'i-lucide-terminal'}<span class="mi-ico i i-lucide-terminal" aria-hidden="true"></span>{/if}
{/snippet}

<svelte:window
  onclick={() => st.open && hideContextMenu()}
  onkeydown={(e) => e.key === 'Escape' && st.open && hideContextMenu()}
/>

{#if st.open}
  <!-- svelte-ignore a11y_no_static_element_interactions a11y_click_events_have_key_events -->
  <div
    class="menu ctx-menu"
    style="position:fixed; left:{st.x}px; top:{st.y}px"
    use:place
    onclick={(e) => e.stopPropagation()}
  >
    {#each st.items as it, i (i)}
      {#if it.sep}
        <div class="menu-sep"></div>
      {:else}
        <button
          class="menu-item{it.danger ? ' danger' : ''}{it.active ? ' active' : ''}"
          disabled={it.disabled}
          onclick={(e) => { e.stopPropagation(); pickItem(it); }}
        >
          {@render menuIcon(it.icon)}
          <span class="mi-label">{it.label}</span>
          {#if it.meta}<span class="meta">{it.meta}</span>{/if}
        </button>
      {/if}
    {/each}
  </div>
{/if}
