<!-- Branch picker overlay (worktree branch selection). Resolves via branch-picker.js. -->
<script>
  import Modal from '../../shared/ui/Modal.svelte';
  import { branchPickerStore as st } from './model.svelte.js';
  import { resolvePick, filterBranches, relTime } from './branch-picker.js';

  let filtered = $derived(filterBranches(st.local, st.remote, st.query));
  let top = $derived((st.tab === 'local' ? st.local : st.remote).slice(0, 5));

  const close = () => resolvePick(null);
  const pickLocal = (b) => resolvePick({ name: b.name, base: undefined });
  const pickRemote = (b) => resolvePick({ name: b.name.replace(/^[^/]+\//, ''), base: b.name });
  function autofocus(node) { setTimeout(() => node.focus(), 0); }
</script>

{#snippet row(b, remote)}
  <li>
    <button type="button" class="flex w-full cursor-pointer items-center justify-between gap-2 rounded px-2 py-1.5 text-left text-[13px] hover:bg-surface-hover"
        onclick={() => (remote ? pickRemote(b) : pickLocal(b))}>
      <span class="truncate font-mono">{b.name}</span>
      {#if !remote && st.taken.includes(b.name)}
        <span class="shrink-0 rounded bg-accent-subtle px-1.5 py-0.5 text-[10px] text-accent">worktree</span>
      {:else}
        <span class="shrink-0 text-[11px] text-fg-dim">{relTime(b.ts)}</span>
      {/if}
    </button>
  </li>
{/snippet}

<Modal open={st.open} width="max-w-lg" onClose={close}>
  <div class="flex items-center gap-2">
    <input
      class="w-full rounded-md border border-line bg-base px-3 py-2 text-[13px] text-fg outline-none focus:border-accent"
      placeholder="Search branches…" bind:value={st.query} use:autofocus
    />
    <button class="icon-btn" title="Close (Esc)" onclick={close}><span class="i-lucide-x"></span></button>
  </div>

  {#if st.recent.length}
    <div class="mt-3 text-[11px] uppercase tracking-wide text-fg-dim">My recent</div>
    <div class="mt-1 flex flex-wrap gap-1.5">
      {#each st.recent as b (b.name)}
        <button class="rounded-md border border-line px-2 py-1 text-[12px] hover:border-accent hover:text-accent"
                title="{b.name} — {relTime(b.ts)}" onclick={() => pickLocal(b)}>{b.name}</button>
      {/each}
    </div>
  {/if}

  {#if !st.query}
    <div class="mt-3 flex gap-1">
      {#each [['local', 'Local'], ['origin', 'Origin']] as [key, label] (key)}
        <button class="rounded-md px-3 py-1 text-[12px] {st.tab === key ? 'bg-surface text-fg' : 'text-fg-dim hover:text-fg'}"
                onclick={() => (st.tab = key)}>{label}</button>
      {/each}
    </div>
  {/if}

  <ul class="mt-2 max-h-80 list-none overflow-y-auto p-0">
    {#if st.query}
      {#if !filtered.length}<li class="px-2 py-2 text-[13px] text-fg-dim">No matching branches</li>{/if}
      {#each filtered as f (f.b.name)}{@render row(f.b, f.remote)}{/each}
    {:else}
      {#if !top.length}<li class="px-2 py-2 text-[13px] text-fg-dim">No branches</li>{/if}
      {#each top as b (b.name)}{@render row(b, st.tab === 'origin')}{/each}
    {/if}
  </ul>
</Modal>
