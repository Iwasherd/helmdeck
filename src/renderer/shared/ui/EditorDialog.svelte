<!-- Singleton create/edit form (openEditor). Mounted once. -->
<script>
  import Modal from './Modal.svelte';
  import { editorStore, closeEditor, saveEditor, deleteEditor } from './editor.svelte.js';

  let nameEl;
  const field = 'w-full rounded-md border border-line bg-base px-3 py-2 text-[13px] text-fg outline-none transition-colors focus:border-accent';
  function save() { if (!saveEditor()) nameEl?.focus(); }
  function autofocus(node) { nameEl = node; setTimeout(() => node.focus(), 50); }
</script>

<Modal open={editorStore.open} title={editorStore.title} width="max-w-xl" onClose={closeEditor}>
  <div class="flex flex-col gap-2">
    <input class={field} bind:value={editorStore.name} placeholder={editorStore.namePlaceholder} use:autofocus />
    {#if editorStore.descPlaceholder}<input class={field} bind:value={editorStore.desc} placeholder={editorStore.descPlaceholder} />{/if}
    <textarea class="{field} resize-y font-mono leading-relaxed" rows={editorStore.bodyRows} bind:value={editorStore.body} placeholder={editorStore.bodyPlaceholder}></textarea>
  </div>
  {#snippet actions()}
    {#if editorStore.canDelete}<button class="btn hover:border-danger hover:text-danger" onclick={deleteEditor}>Delete</button>{/if}
    <div class="flex-1"></div>
    <button class="btn" onclick={closeEditor}>Cancel</button>
    <button class="btn-primary" onclick={save}>Save</button>
  {/snippet}
</Modal>
