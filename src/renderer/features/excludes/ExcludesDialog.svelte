<!-- Excluded files/folders dialog. props: onRestore(rel) — return a path to the tree. -->
<script>
  import Modal from '../../shared/ui/Modal.svelte';
  import { excludesStore } from './model.svelte.js';
  import { closeExcludes } from './excludes.js';

  let { onRestore = () => {} } = $props();
</script>

<Modal open={excludesStore.open} title="Excluded files & folders" onClose={closeExcludes}>
  <div class="mb-3 text-xs leading-relaxed text-fg-dim">
    Hidden from the file tree and from the model (the agent can't read, search or edit them).
  </div>
  <ul id="ex-list" class="m-0 max-h-75 list-none overflow-y-auto p-0">
    {#if !excludesStore.list.length}
      <li class="px-1 py-2 text-[13px] text-fg-dim">Empty. Right-click a file or folder in the tree → "Exclude".</li>
    {:else}
      {#each excludesStore.list as rel (rel)}
        <li class="flex items-center justify-between gap-2 border-b border-line py-1.5 text-[13px] text-fg">
          <span class="truncate font-mono">{rel}</span>
          <button class="icon-btn h-6 w-6 shrink-0 hover:text-danger" title="Restore to tree" onclick={() => onRestore(rel)}>
            <span class="i-lucide-x"></span>
          </button>
        </li>
      {/each}
    {/if}
  </ul>
  {#snippet actions()}
    <button class="btn" onclick={closeExcludes}>Close</button>
  {/snippet}
</Modal>
