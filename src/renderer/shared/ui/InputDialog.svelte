<!-- Singleton for the universal text prompt (promptText). Mounted once. -->
<script>
  import Modal from './Modal.svelte';
  import { promptStore, resolvePrompt } from './prompt.svelte.js';

  let field = $state('');
  // seed the starting value on each open
  $effect(() => { if (promptStore.open) field = promptStore.value; });

  const ok = () => resolvePrompt(promptStore.confirm ? true : promptStore.alert ? undefined : (field.trim() || null));
  const cancel = () => resolvePrompt(promptStore.confirm ? false : null);
  const onKey = (e) => {
    if (e.key === 'Enter' && (!promptStore.multiline || e.metaKey || e.ctrlKey)) { e.preventDefault(); ok(); }
  };

  // focus + select when the field appears
  function autofocus(node) { node.focus(); node.select?.(); }
</script>

<Modal open={promptStore.open} title={promptStore.title} onClose={cancel}>
  {#if promptStore.desc}<div class="mb-3 whitespace-pre-wrap text-[13px] text-fg-dim">{promptStore.desc}</div>{/if}
  {#if !promptStore.alert && !promptStore.confirm}
    {#if promptStore.multiline}
      <textarea
        class="min-h-48 w-full resize-y rounded-md border border-line bg-base px-3 py-2 text-[13px] text-fg outline-none transition-colors focus:border-accent"
        bind:value={field}
        placeholder={promptStore.placeholder}
        onkeydown={onKey}
        use:autofocus
      ></textarea>
    {:else}
      <input
        class="w-full rounded-md border border-line bg-base px-3 py-2 text-[13px] text-fg outline-none transition-colors focus:border-accent"
        bind:value={field}
        placeholder={promptStore.placeholder}
        onkeydown={onKey}
        use:autofocus
      />
    {/if}
  {/if}
  {#snippet actions()}
    {#if !promptStore.alert}<button class="btn" onclick={cancel}>Cancel</button>{/if}
    <button class="btn-primary" onclick={ok}>{promptStore.okLabel || 'OK'}</button>
  {/snippet}
</Modal>
