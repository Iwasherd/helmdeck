<!-- Reusable modal primitive: dim backdrop, centered card, close on Esc and backdrop click.
     Body = children, buttons = the actions snippet. -->
<script>
  let {
    open = false,
    title = '',
    width = 'max-w-md',
    onClose = () => {},
    children,
    actions,
  } = $props();

  function onKey(e) { if (open && e.key === 'Escape') { e.preventDefault(); onClose(); } }
</script>

<svelte:window onkeydown={onKey} />

{#if open}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="fixed inset-0 z-modal flex items-center justify-center bg-black/50 p-4" onclick={onClose}>
    <div class="w-full {width} rounded-lg border border-line bg-surface p-4 shadow-lg" onclick={(e) => e.stopPropagation()}>
      {#if title}<h2 class="m-0 mb-3 text-base font-semibold text-fg">{title}</h2>{/if}
      {@render children?.()}
      {#if actions}<div class="mt-4 flex items-center justify-end gap-2">{@render actions()}</div>{/if}
    </div>
  </div>
{/if}
