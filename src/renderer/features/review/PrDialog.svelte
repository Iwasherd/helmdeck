<!-- Singleton create/edit pull-request form (openPrDialog). Mounted once in app.js.
     Create mode shows the head→base branch selects; edit mode is title + description only
     (base is changed from the topbar dropdown, close/reopen from the PR actions menu). -->
<script>
  import Modal from '../../shared/ui/Modal.svelte';
  import { prDialogStore as d, closePrDialog, submitPrDialog } from './pr-dialog.svelte.js';

  const field = 'w-full rounded-md border border-line bg-base px-3 py-2 text-[13px] text-fg outline-none transition-colors focus:border-accent';
  const sel = 'rounded-md border border-line bg-base px-2 py-1 text-[13px] text-fg outline-none focus:border-accent';
  let titleEl;
  function autofocus(node) { titleEl = node; setTimeout(() => node.focus(), 50); }
</script>

<Modal open={d.open} title={d.mode === 'create' ? 'Create pull request' : 'Edit pull request'} width="max-w-xl" onClose={closePrDialog}>
  <div class="flex flex-col gap-2">
    <input class={field} bind:value={d.title} placeholder="Title" use:autofocus />
    <textarea class="{field} resize-y font-mono leading-relaxed" rows="8" bind:value={d.body} placeholder="Description (optional)"></textarea>
    {#if d.mode === 'create'}
      <div class="flex flex-wrap items-center gap-2 text-[13px] text-fg-dim">
        <span>From</span>
        <select class={sel} bind:value={d.head}>
          {#each d.branches as b (b)}<option value={b}>{b}</option>{/each}
        </select>
        <span>into</span>
        <select class={sel} bind:value={d.base}>
          {#each d.branches as b (b)}<option value={b}>{b}</option>{/each}
        </select>
      </div>
    {/if}
    {#if d.error}<div class="text-[12px] text-danger whitespace-pre-wrap">{d.error}</div>{/if}
  </div>
  {#snippet actions()}
    <button class="btn" onclick={closePrDialog}>Cancel</button>
    <button class="btn-primary" disabled={d.busy} onclick={submitPrDialog}>{d.busy ? '…' : d.mode === 'create' ? 'Create' : 'Save'}</button>
  {/snippet}
</Modal>
