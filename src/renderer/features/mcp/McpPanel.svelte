<!-- MCP servers panel. Rendered from mcpStore.servers; refreshMcp in app.js fills the store
     and updates the menu badge. Keeps id="mcp-list" and mcp-* classes for global CSS.
     props: onAuth(name), onToggle(name, enable), onReconnect(name) — may be async. -->
<script>
  import { mcpStore } from './model.svelte.js';

  let { onAuth = () => {}, onToggle = () => {}, onReconnect = () => {} } = $props();

  const LABEL = {
    connected: 'connected', failed: 'failed', 'needs-auth': 'needs auth',
    pending: 'connecting…', disabled: 'disabled',
  };
  const meta = (s) => (LABEL[s.status] || s.status) + (s.error ? ` — ${s.error}` : '');

  // A button is disabled during its operation; fresh store status clears the busy flag.
  let working = $state({});
  $effect(() => { mcpStore.servers; working = {}; });

  async function run(key, fn) {
    if (working[key]) return;
    working = { ...working, [key]: true };
    try { await fn(); } catch { working = { ...working, [key]: false }; }
  }
</script>

<ul id="mcp-list">
  {#if !mcpStore.servers.length}
    <li class="mcp-empty">No MCP servers configured</li>
  {:else}
    {#each mcpStore.servers as srv (srv.name)}
      <li class="mcp-row">
        <span class="mcp-dot {srv.status}"></span>
        <div class="mcp-info">
          <div class="mcp-name">{srv.name}</div>
          <div class="mcp-meta">{meta(srv)}</div>
        </div>
        <div class="mcp-actions">
          {#if srv.status === 'needs-auth'}
            <button class="mcp-auth" disabled={working[srv.name + ':auth']}
                    onclick={() => run(srv.name + ':auth', () => onAuth(srv.name))}>Authenticate</button>
          {/if}
          {#if srv.status === 'disabled'}
            <button disabled={working[srv.name + ':toggle']}
                    onclick={() => run(srv.name + ':toggle', () => onToggle(srv.name, true))}>Enable</button>
          {:else}
            <button disabled={working[srv.name + ':toggle']}
                    onclick={() => run(srv.name + ':toggle', () => onToggle(srv.name, false))}>Disable</button>
            <button title="Reconnect" disabled={working[srv.name + ':rc']}
                    onclick={() => run(srv.name + ':rc', () => onReconnect(srv.name))}><span class="i-lucide-refresh-cw"></span></button>
          {/if}
        </div>
      </li>
    {/each}
  {/if}
</ul>
