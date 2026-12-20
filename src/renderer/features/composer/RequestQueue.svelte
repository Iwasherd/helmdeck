<svelte:options runes={true} />

<script>
  import { requestQueueStore } from './model.svelte.js';

  let {
    onSendNow = () => {},
    onMove = () => {},
    onRemove = () => {},
    onClear = () => {},
  } = $props();

  const queuedTime = (value) => new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
</script>

{#if requestQueueStore.items.length}
  <section id="request-queue" class:open={requestQueueStore.open} aria-label="Message queue">
    <div class="rq-head">
      <button type="button" class="rq-toggle" aria-expanded={requestQueueStore.open}
              onclick={() => { requestQueueStore.open = !requestQueueStore.open; }}>
        <span class="i-lucide-list-ordered rq-svg"></span>
        <span>Queue</span>
        <span class="rq-count">{requestQueueStore.items.length}</span>
        <span class={`${requestQueueStore.open ? 'i-lucide-chevron-down' : 'i-lucide-chevron-up'} rq-svg`}></span>
      </button>
      {#if requestQueueStore.open}
        <button type="button" class="rq-icon" title="Clear queue" aria-label="Clear queue" onclick={onClear}>
          <span class="i-lucide-trash-2 rq-svg"></span>
        </button>
      {/if}
    </div>

    {#if requestQueueStore.open}
      <div class="rq-list">
        {#each requestQueueStore.items as item, index (item.id)}
          <article class="rq-item" class:dispatching={requestQueueStore.dispatchingId === item.id}>
            <div class="rq-order">{index + 1}</div>
            <div class="rq-content">
              {#if item.label}<div class="rq-label">{item.label}</div>{/if}
              <div class="rq-text">{item.text || '(attachments and context)'}</div>
              <div class="rq-meta">
                <span>{queuedTime(item.queuedAt)}</span>
                {#if item.attachments.length}<span><span class="i-lucide-paperclip rq-svg-meta"></span>{item.attachments.join(', ')}</span>{/if}
                {#if item.pasteCount}<span><span class="i-lucide-clipboard rq-svg-meta"></span>{item.pasteCount}</span>{/if}
                {#if item.reviewCount}<span><span class="i-lucide-message-square-text rq-svg-meta"></span>{item.reviewCount}</span>{/if}
              </div>
            </div>
            <div class="rq-actions">
              <button type="button" class="rq-icon" title="Move up" aria-label="Move up"
                      disabled={index === 0 || requestQueueStore.dispatchingId === item.id}
                      onclick={() => onMove(item.id, -1)}><span class="i-lucide-chevron-up rq-svg"></span></button>
              <button type="button" class="rq-icon" title="Move down" aria-label="Move down"
                      disabled={index === requestQueueStore.items.length - 1 || requestQueueStore.dispatchingId === item.id}
                      onclick={() => onMove(item.id, 1)}><span class="i-lucide-chevron-down rq-svg"></span></button>
              <button type="button" class="rq-send-now" disabled={!!requestQueueStore.dispatchingId}
                      onclick={() => onSendNow(item.id)}>
                <span class={`${requestQueueStore.dispatchingId === item.id ? 'i-lucide-loader-circle rq-spin' : 'i-lucide-zap'} rq-svg`}></span>
                Send now
              </button>
              <button type="button" class="rq-icon danger" title="Remove" aria-label="Remove"
                      disabled={requestQueueStore.dispatchingId === item.id}
                      onclick={() => onRemove(item.id)}><span class="i-lucide-x rq-svg"></span></button>
            </div>
          </article>
        {/each}
      </div>
    {/if}
  </section>
{/if}

<style>
  #request-queue {
    margin: 0 0 7px;
    border: 1px solid var(--line);
    border-radius: var(--radius-sm);
    background: var(--panel);
    overflow: hidden;
  }
  .rq-head { display: flex; align-items: center; min-height: 32px; padding: 0 6px; }
  .rq-toggle {
    flex: 1; min-width: 0; height: 31px; padding: 0 5px;
    display: flex; align-items: center; gap: 7px;
    border: 0; background: transparent; color: var(--ink-2); cursor: pointer;
    font: inherit; font-size: 12.5px; font-weight: 600; text-align: left;
  }
  .rq-svg { width: 14px; height: 14px; flex: none; }
  .rq-toggle > :global(span:last-child) { margin-left: auto; }
  .rq-count {
    min-width: 18px; height: 18px; padding: 0 5px;
    display: inline-flex; align-items: center; justify-content: center;
    border-radius: 9px; background: var(--accent-soft); color: var(--accent);
    font-family: var(--mono); font-size: 10.5px;
  }
  .rq-list { max-height: 280px; overflow: auto; border-top: 1px solid var(--line); }
  .rq-item {
    display: grid; grid-template-columns: 22px minmax(0, 1fr) auto;
    gap: 8px; align-items: start; padding: 9px 8px;
    border-bottom: 1px solid var(--line); background: var(--panel);
  }
  .rq-item:last-child { border-bottom: 0; }
  .rq-item.dispatching { background: var(--panel-2); }
  .rq-order {
    width: 20px; height: 20px; display: inline-flex; align-items: center; justify-content: center;
    border-radius: 50%; background: var(--panel-3); color: var(--ink-3);
    font-family: var(--mono); font-size: 10px;
  }
  .rq-content { min-width: 0; }
  .rq-label { margin-bottom: 3px; color: var(--accent); font-size: 11.5px; font-weight: 600; }
  .rq-text {
    color: var(--ink); font-size: 12.5px; line-height: 1.45;
    white-space: pre-wrap; overflow-wrap: anywhere;
  }
  .rq-meta { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 5px; color: var(--ink-3); font-size: 10.5px; }
  .rq-meta span { display: inline-flex; align-items: center; gap: 4px; min-width: 0; }
  .rq-svg-meta { width: 11px; height: 11px; flex: none; }
  .rq-actions { display: flex; align-items: center; gap: 2px; }
  .rq-icon {
    width: 26px; height: 26px; padding: 0; display: inline-flex; align-items: center; justify-content: center;
    border: 0; border-radius: var(--radius-sm); background: transparent; color: var(--ink-3); cursor: pointer;
  }
  .rq-icon:hover:not(:disabled) { background: var(--panel-3); color: var(--ink); }
  .rq-icon.danger:hover:not(:disabled) { color: var(--del); }
  .rq-icon:disabled { opacity: .3; cursor: default; }
  .rq-send-now {
    height: 26px; padding: 0 8px; display: inline-flex; align-items: center; gap: 5px;
    border: 1px solid var(--accent-line); border-radius: var(--radius-sm);
    background: var(--accent-soft); color: var(--accent); cursor: pointer;
    font: inherit; font-size: 11.5px; font-weight: 600;
  }
  .rq-send-now:hover:not(:disabled) { background: var(--accent); color: var(--accent-ink); }
  .rq-send-now:disabled { opacity: .55; cursor: default; }
  .rq-send-now .rq-svg { width: 13px; height: 13px; }
  .rq-spin { animation: rq-spin .8s linear infinite; }
  @keyframes rq-spin { to { transform: rotate(360deg); } }
  @media (max-width: 720px) {
    .rq-item { grid-template-columns: 22px minmax(0, 1fr); }
    .rq-actions { grid-column: 2; justify-content: flex-end; }
  }
</style>
