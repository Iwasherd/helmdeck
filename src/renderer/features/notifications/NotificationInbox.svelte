<script>
  import { onMount } from 'svelte';
  import deck from '../../shared/ipc/deck.js';
  import MonitorActivity from './MonitorActivity.svelte';
  let { onOpen = async () => {} } = $props();
  let open = $state(false);
  let unreadOnly = $state(false);
  let monitorView = $state(false);
  let inbox = $state({ revision: -1, items: [] });
  let error = $state('');
  let loading = $state(true);
  let navigating = $state(false);
  let trigger;
  const unread = $derived(inbox.items.filter((item) => !item.readAt).length);
  const visible = $derived(inbox.items.filter((item) => !unreadOnly || !item.readAt));
  function accept(value) {
    if (value && value.revision >= inbox.revision) inbox = value;
  }
  async function update(action) {
    error = '';
    try { accept(await action()); }
    catch { error = 'Could not update notifications'; }
  }
  async function navigate(item) {
    if (navigating) return;
    navigating = true;
    error = '';
    try {
      await onOpen(item);
      accept(await deck.markNotificationRead(item.id));
      open = false;
    } catch (e) {
      error = e?.message || 'Could not open project';
      open = true;
    } finally { navigating = false; }
  }
  function close() { open = false; trigger?.focus(); }
  onMount(() => {
    let active = true;
    const unsubscribe = deck.onNotificationsChanged?.(accept);
    const unsubscribeOpen = deck.onNotificationOpen?.(navigate);
    Promise.resolve().then(() => deck.listNotifications()).then((value) => {
      if (active) accept(value);
    }).catch(() => { if (active) error = 'Could not load notifications'; })
      .finally(() => { if (active) loading = false; });
    return () => { active = false; unsubscribe?.(); unsubscribeOpen?.(); };
  });
</script>

<svelte:window onkeydown={(e) => { if (open && e.key === 'Escape') { e.stopPropagation(); close(); } }} />
<button bind:this={trigger} class="railbtn notification-trigger" class:active={open}
  title="Notifications" aria-label={`Notifications${unread ? ` (${unread} unread)` : ''}`}
  aria-expanded={open} aria-controls="notification-inbox" onclick={() => { open = !open; }}>
  <span class="i-lucide-bell"></span>
  {#if unread}<span class="count">{unread > 99 ? '99+' : unread}</span>{/if}
</button>
{#if open}
  <button class="inbox-backdrop" aria-label="Close notifications" onclick={close}></button>
  <section id="notification-inbox" class="inbox" aria-label="Notifications">
    <header>
      <strong>Notifications</strong>
      <button title="Mark all read" aria-label="Mark all read" disabled={!unread} onclick={() => update(() => deck.markNotificationRead())}><span class="i-lucide-check-check"></span></button>
      <button title="Clear read notifications" aria-label="Clear read notifications" disabled={!inbox.items.some((i) => i.readAt)} onclick={() => update(() => deck.clearReadNotifications())}><span class="i-lucide-trash-2"></span></button>
      <button title="Close" aria-label="Close" onclick={close}><span class="i-lucide-x"></span></button>
    </header>
    <div class="filters">
      <button class:selected={!monitorView && !unreadOnly} aria-pressed={!monitorView && !unreadOnly} onclick={() => { unreadOnly = false; monitorView = false; }}>All</button>
      <button class:selected={!monitorView && unreadOnly} aria-pressed={!monitorView && unreadOnly} onclick={() => { unreadOnly = true; monitorView = false; }}>Unread ({unread})</button>
      <button class:selected={monitorView} aria-pressed={monitorView} onclick={() => { monitorView = true; }}>MR monitor</button>
    </div>
    {#if error}<p role="alert">{error}</p>{/if}
    {#if monitorView}
      <MonitorActivity onOpen={async (item) => { await onOpen(item); open = false; }} />
    {:else}
    <div class="events">
      {#each visible as item (item.id)}
        <button class="event" class:unread={!item.readAt} disabled={navigating} onclick={() => navigate(item)}>
          <span class="project">{item.projectName}</span>
          <span class="message">{item.message}</span>
          <time datetime={new Date(item.createdAt).toISOString()}>{new Date(item.createdAt).toLocaleString()}</time>
        </button>
      {:else}
        <p>{loading ? 'Loading...' : unreadOnly ? 'No unread notifications' : 'No notifications yet'}</p>
      {/each}
    </div>
    {/if}
  </section>
{/if}

<style>
  .notification-trigger { position: relative; }
  .count { position: absolute; top: 0; right: 0; background: var(--accent, #4bc2a1); color: var(--accent-ink, #101513); font-size: 9px; line-height: 14px; min-width: 14px; padding: 0 2px; border-radius: 4px; }
  .inbox-backdrop { position: fixed; inset: 0; z-index: 1099; background: transparent; border: 0; cursor: default; }
  .inbox { position: fixed; z-index: 1100; left: 44px; top: 42px; width: min(420px, calc(100vw - 52px)); max-height: calc(100dvh - 56px); display: flex; flex-direction: column; background: var(--panel, #101818); color: var(--ink, #d4dddc); border: 1px solid var(--line-strong, #33403f); border-radius: 6px; box-shadow: 0 8px 28px #0006; text-align: left; letter-spacing: 0; }
  header { display: flex; align-items: center; gap: 4px; padding: 10px 12px; border-bottom: 1px solid var(--line-strong, #33403f); }
  strong { flex: 1; font-size: 14px; }
  header button { width: 28px; height: 28px; display: grid; place-items: center; }
  button { color: inherit; background: transparent; border: 0; cursor: pointer; }
  button:disabled { opacity: .5; cursor: default; }
  button:focus-visible { outline: 2px solid var(--accent, #4bc2a1); outline-offset: -2px; }
  .filters { display: flex; gap: 8px; padding: 6px 12px; border-bottom: 1px solid var(--line-strong, #33403f); }
  .filters button { padding: 6px; border-bottom: 2px solid transparent; }
  .filters .selected { border-bottom-color: var(--accent, #4bc2a1); }
  .events { overflow-y: auto; min-height: 0; }
  .event { width: 100%; padding: 12px 14px; display: grid; gap: 5px; text-align: left; border-bottom: 1px solid var(--line-strong, #33403f); border-left: 3px solid transparent; overflow-wrap: anywhere; }
  .event:hover { background: var(--panel-2, #ffffff08); }
  .event.unread { border-left-color: var(--accent, #4bc2a1); }
  .project { font-weight: 600; font-size: 12px; }
  .message { font-size: 12px; line-height: 1.5; }
  time { font-size: 10px; opacity: .65; }
  p { margin: 16px; font-size: 12px; }
  [role='alert'] { color: #eead72; }
</style>
