<script>
  import deck from '../../shared/ipc/deck.js';
  import { projectTicketsStore as s } from './model.svelte.js';
  import { closeProjectTickets, loadProjectTickets, createTicketWorktree } from './project-tickets.js';

  let { onCreate, onOpen, onAnalyze } = $props();
  let search = $state('');
  $effect(() => { s.projectId; search = ''; });

  // First-run discovery (resolve tracker, identity, paginate tickets) can take minutes, so
  // show a live elapsed counter: a bare spinner for that long reads as hung.
  let elapsed = $state(0);
  $effect(() => {
    if (!(s.loading && !s.snapshot)) { elapsed = 0; return; }
    const start = Date.now();
    const id = setInterval(() => { elapsed = Math.floor((Date.now() - start) / 1000); }, 1000);
    return () => clearInterval(id);
  });
  const formatElapsed = (sec) => (sec >= 60 ? `${Math.floor(sec / 60)}m ${String(sec % 60).padStart(2, '0')}s` : `${sec}s`);

  // Analyze runs in the worktree's own chat session (async), so it is offered only once a
  // branch exists; the handler opens that worktree and streams the review in chat.
  const analyze = (ticket) => onAnalyze(s.projectId, ticket);

  // Priority order mirrors the backend rank (0 highest … 4 none); grouping makes it visible.
  const PRIORITY = {
    0: { label: 'Urgent', tone: 'urgent' },
    1: { label: 'High', tone: 'high' },
    2: { label: 'Medium', tone: 'medium' },
    3: { label: 'Low', tone: 'low' },
    4: { label: 'No priority', tone: 'none' },
  };
  function rankOf(ticket) {
    if (Number.isInteger(ticket.priorityRank)) return Math.min(4, Math.max(0, ticket.priorityRank));
    const key = String(ticket.priorityLabel || '').toLowerCase();
    if (key.includes('urgent') || key.includes('critical')) return 0;
    if (key.includes('high')) return 1;
    if (key.includes('medium') || key.includes('normal')) return 2;
    if (key.includes('low')) return 3;
    return 4;
  }
  // Status pill tone by normalized tracker category (falls back to neutral when absent).
  const STATUS_TONE = { blocked: 'blocked', in_progress: 'active', review: 'review', todo: 'todo', backlog: 'todo', unknown: 'todo' };
  const statusTone = (ticket) => STATUS_TONE[ticket.statusCategory] || 'todo';

  const FILTERS = [
    { value: 'all', label: 'All' },
    { value: 'with', label: 'With worktree' },
    { value: 'without', label: 'Without worktree' },
  ];

  const filtered = $derived((s.snapshot?.tickets || []).filter((ticket) => {
    const matches = `${ticket.key} ${ticket.title} ${ticket.status}`.toLowerCase().includes(search.toLowerCase());
    return matches && (s.filter === 'all' || (s.filter === 'with' ? ticket.worktrees.length > 0 : !ticket.worktrees.length));
  }));
  // Keep the backend's priority/status/freshness order, but bucket into priority sections.
  const groups = $derived.by(() => {
    const buckets = new Map();
    for (const ticket of filtered) {
      const rank = rankOf(ticket);
      if (!buckets.has(rank)) buckets.set(rank, []);
      buckets.get(rank).push(ticket);
    }
    return [...buckets.keys()].sort((a, b) => a - b).map((rank) => ({ rank, ...PRIORITY[rank], items: buckets.get(rank) }));
  });

  const openWorktree = async (worktree) => {
    try { await onOpen(s.projectId, worktree); closeProjectTickets(); }
    catch (error) { s.error = error.message || String(error); }
  };
</script>

<svelte:window onkeydown={(event) => { if (s.open && event.key === 'Escape' && !s.creating) closeProjectTickets(); }} />

{#if s.open}
  <div class="tickets-overlay">
    <button class="tickets-scrim" aria-label="Close my tickets" disabled={!!s.creating} onclick={closeProjectTickets}></button>
    <div class="tickets-dialog" role="dialog" aria-modal="true" aria-label="My tickets" tabindex="-1">
      <header class="tickets-head">
        <div class="tickets-heading">
          <h2>My tickets <span class="tickets-project">{s.projectName}</span></h2>
          <p>Assigned to you, ordered by priority</p>
        </div>
        <button class="btn-ghost" disabled={s.loading || !!s.creating} onclick={() => loadProjectTickets(true)}>
          <span class="i-lucide-refresh-cw" class:spin={s.loading} aria-hidden="true"></span>
          <span>Refresh</span>
        </button>
        <button class="btn-icon" aria-label="Close my tickets" disabled={!!s.creating} onclick={closeProjectTickets}>
          <span class="i-lucide-x" aria-hidden="true"></span>
        </button>
      </header>

      <div class="tickets-toolbar">
        <div class="tickets-search">
          <span class="i-lucide-search" aria-hidden="true"></span>
          <input aria-label="Search tickets" placeholder="Search tickets…" bind:value={search} />
        </div>
        <div class="tickets-filter" role="radiogroup" aria-label="Worktree filter">
          {#each FILTERS as option (option.value)}
            <button
              role="radio"
              aria-checked={s.filter === option.value}
              aria-label={option.label}
              class:active={s.filter === option.value}
              onclick={() => (s.filter = option.value)}
            >{option.label}</button>
          {/each}
        </div>
      </div>

      {#if s.loading && !s.snapshot}
        <div class="tickets-loading" role="status">
          <span class="i-lucide-loader-circle spin" aria-hidden="true"></span>
          <div class="loading-copy">
            <span class="loading-title">Finding your tracker and assigned tickets… <span class="loading-elapsed">{formatElapsed(elapsed)}</span></span>
            <span class="loading-hint">First lookup scans the repo and queries your tracker — this can take a few minutes.</span>
          </div>
        </div>
      {/if}
      {#if s.error}
        <p class="tickets-error" role="alert"><span class="i-lucide-circle-alert" aria-hidden="true"></span> {s.error}{s.snapshot ? ' · Showing the previous snapshot.' : ''}</p>
      {/if}

      {#if s.snapshot}
        <div class="tickets-meta">
          <span class="tickets-source" title={s.snapshot.source}>
            <span class="dot"></span>{s.snapshot.provider} · {s.snapshot.scope} · {s.snapshot.assignee}
          </span>
          <span class="tickets-count">{filtered.length} of {s.snapshot.tickets.length}</span>
          <span class="tickets-updated">Updated {new Date(s.snapshot.fetchedAt).toLocaleString()}{s.loading ? ' · refreshing…' : ''}</span>
        </div>
        {#if s.snapshot.worktreeError}
          <p class="tickets-error" role="alert"><span class="i-lucide-circle-alert" aria-hidden="true"></span> {s.snapshot.worktreeError} · Worktree status is unknown.</p>
        {/if}

        <div class="tickets-list">
          {#each groups as group (group.rank)}
            <div class="tickets-group">
              <div class="group-head tone-{group.tone}">
                <span class="group-dot"></span>
                <span class="group-label">{group.label}</span>
                <span class="group-count">{group.items.length}</span>
              </div>
              {#each group.items as ticket (ticket.url)}
                <article class="ticket-card tone-{group.tone}">
                  <div class="ticket-body">
                    <div class="ticket-top">
                      <button class="ticket-title" onclick={() => deck.openExternal(ticket.url)}>
                        <span class="ticket-key">{ticket.key}</span> · {ticket.title}
                        <span class="i-lucide-external-link link-ico" aria-hidden="true"></span>
                      </button>
                    </div>
                    <div class="ticket-tags">
                      <span class="pill status-{statusTone(ticket)}">{ticket.status}</span>
                      <span class="pill priority">{ticket.priorityLabel}</span>
                      {#if ticket.worktrees.length}
                        {#each ticket.worktrees as worktree (worktree.path)}
                          <button class="pill worktree" title={worktree.path} disabled={!!s.creating} onclick={() => openWorktree(worktree)} aria-label={`Open worktree · ${worktree.branch || worktree.path}`}>
                            <span class="i-lucide-folder-git-2" aria-hidden="true"></span>
                            {worktree.branch || worktree.path}
                          </button>
                        {/each}
                      {:else}
                        <span class="pill missing">
                          <span class="i-lucide-git-branch" aria-hidden="true"></span>
                          {s.snapshot.worktreeError ? 'Worktree status unknown' : 'No worktree'}
                        </span>
                      {/if}
                    </div>
                  </div>
                  <div class="ticket-actions">
                    {#if ticket.worktrees.length}
                      <button class="btn-analyze" disabled={!!s.creating} onclick={() => analyze(ticket)}>
                        <span class="i-lucide-scan-search" aria-hidden="true"></span> Analyze
                      </button>
                    {:else}
                      <button class="btn-create" disabled={s.loading || !!s.creating || !!s.snapshot.worktreeError} onclick={() => createTicketWorktree(ticket, onCreate, onOpen)}>
                        {#if s.creating === ticket.url}
                          <span class="i-lucide-loader-circle spin" aria-hidden="true"></span> Checking…
                        {:else}
                          <span class="i-lucide-plus" aria-hidden="true"></span> Create worktree
                        {/if}
                      </button>
                    {/if}
                  </div>
                </article>
              {/each}
            </div>
          {:else}
            <p class="tickets-empty">
              {s.snapshot.tickets.length ? 'No tickets match these filters.' : 'No unfinished tickets assigned to you in this project.'}
            </p>
          {/each}
        </div>
      {/if}
    </div>
  </div>
{/if}

<style>
  .tickets-overlay { position:fixed; inset:0; z-index:var(--z-modal,2000); display:grid; place-items:center; padding:24px; }
  .tickets-scrim { position:absolute; inset:0; border:0; width:100%; height:100%; background:color-mix(in srgb, var(--bg-sunken) 72%, transparent); backdrop-filter:blur(3px); }
  .tickets-dialog {
    position:relative; width:min(960px,100%); max-height:86vh; display:flex; flex-direction:column; gap:14px;
    background:var(--bg-elevated); color:var(--text); border:1px solid var(--border-strong);
    border-radius:var(--radius-xl,12px); padding:20px 22px; box-shadow:var(--shadow-lg);
  }

  /* Header */
  .tickets-head { display:flex; align-items:flex-start; gap:10px; }
  .tickets-heading { flex:1; min-width:0; }
  .tickets-heading h2 { margin:0; font-size:17px; font-weight:650; display:flex; align-items:center; gap:8px; }
  .tickets-project { font-size:12px; font-weight:550; padding:2px 8px; border-radius:999px; background:var(--accent-subtle); color:var(--accent); border:1px solid var(--accent-strong); }
  .tickets-heading p { margin:3px 0 0; font-size:12px; color:var(--text-muted); }

  /* Buttons */
  button { font:inherit; cursor:pointer; color:inherit; }
  button:disabled { cursor:default; opacity:.5; }
  .btn-ghost { display:inline-flex; align-items:center; gap:6px; padding:7px 11px; font-size:13px; border:1px solid var(--border); border-radius:var(--radius-md,6px); background:var(--surface); transition:background .12s, border-color .12s; }
  .btn-ghost:hover:not(:disabled) { background:var(--surface-hover); border-color:var(--border-strong); }
  .btn-icon { display:grid; place-items:center; width:32px; height:32px; border:1px solid var(--border); border-radius:var(--radius-md,6px); background:var(--surface); font-size:15px; transition:background .12s; }
  .btn-icon:hover:not(:disabled) { background:var(--surface-hover); }

  /* Toolbar */
  .tickets-toolbar { display:flex; gap:10px; align-items:center; flex-wrap:wrap; }
  .tickets-search { position:relative; flex:1; min-width:180px; display:flex; align-items:center; }
  .tickets-search span { position:absolute; left:10px; color:var(--text-muted); font-size:15px; pointer-events:none; }
  .tickets-search input { width:100%; padding:8px 10px 8px 32px; font:inherit; color:inherit; background:var(--surface); border:1px solid var(--border); border-radius:var(--radius-md,6px); }
  .tickets-search input:focus { outline:none; border-color:var(--accent); box-shadow:0 0 0 2px var(--accent-subtle); }
  .tickets-filter { display:inline-flex; padding:3px; gap:2px; background:var(--surface); border:1px solid var(--border); border-radius:var(--radius-lg,9px); }
  .tickets-filter button { padding:5px 11px; font-size:12.5px; border:0; border-radius:var(--radius-sm,6px); background:transparent; color:var(--text-dim); transition:background .12s, color .12s; }
  .tickets-filter button:hover { color:var(--text); }
  .tickets-filter button.active { background:var(--bg-elevated); color:var(--text); box-shadow:var(--shadow-sm); }

  /* Status / errors */
  .tickets-error { margin:0; font-size:12.5px; display:flex; align-items:center; gap:7px; }
  .tickets-loading { display:flex; align-items:flex-start; gap:10px; padding:11px 13px; background:var(--surface); border:1px solid var(--border); border-radius:var(--radius-md,6px); }
  .tickets-loading > .spin { margin-top:1px; font-size:16px; color:var(--accent); }
  .loading-copy { display:flex; flex-direction:column; gap:3px; min-width:0; }
  .loading-title { font-size:13px; color:var(--text); }
  .loading-elapsed { font-family:var(--font-mono,monospace); font-size:11.5px; color:var(--text-muted); }
  .loading-hint { font-size:11.5px; color:var(--text-muted); }
  .tickets-error { color:var(--danger); padding:9px 11px; background:color-mix(in srgb, var(--danger) 10%, transparent); border:1px solid color-mix(in srgb, var(--danger) 32%, transparent); border-radius:var(--radius-md,6px); }

  /* Meta row */
  .tickets-meta { display:flex; align-items:center; gap:12px; flex-wrap:wrap; font-size:11.5px; color:var(--text-muted); }
  .tickets-source { display:inline-flex; align-items:center; gap:6px; }
  .tickets-source .dot { width:6px; height:6px; border-radius:50%; background:var(--accent); }
  .tickets-count { padding:2px 8px; border-radius:999px; background:var(--surface); border:1px solid var(--border); color:var(--text-dim); }
  .tickets-updated { margin-left:auto; }

  /* List + groups */
  .tickets-list { overflow:auto; min-height:120px; display:flex; flex-direction:column; gap:16px; margin:0 -4px; padding:2px 4px; }
  .tickets-group { display:flex; flex-direction:column; gap:7px; }
  .group-head { position:sticky; top:0; z-index:1; display:flex; align-items:center; gap:8px; padding:4px 2px; font-size:11px; font-weight:650; text-transform:uppercase; letter-spacing:.055em; background:var(--bg-elevated); }
  .group-dot { width:9px; height:9px; border-radius:50%; background:var(--tone); }
  .group-label { color:var(--text-dim); }
  .group-count { color:var(--text-muted); font-weight:550; }

  /* Ticket card */
  .ticket-card {
    position:relative; display:flex; align-items:center; gap:14px; padding:12px 14px 12px 16px;
    background:var(--surface); border:1px solid var(--border); border-radius:var(--radius-lg,9px);
    transition:border-color .12s, background .12s;
  }
  .ticket-card::before { content:''; position:absolute; left:0; top:0; bottom:0; width:3px; border-radius:var(--radius-lg,9px) 0 0 var(--radius-lg,9px); background:var(--tone); }
  .ticket-card:hover { border-color:var(--border-strong); background:var(--surface-hover); }
  .ticket-body { flex:1; min-width:0; display:flex; flex-direction:column; gap:8px; }
  .ticket-title { display:inline-flex; align-items:center; gap:6px; max-width:100%; padding:0; border:0; background:none; text-align:left; font-size:14px; font-weight:600; color:var(--text); }
  .ticket-title:hover { color:var(--accent); }
  .ticket-key { font-family:var(--font-mono,monospace); font-size:11.5px; font-weight:600; color:var(--text-muted); }
  .link-ico { font-size:13px; opacity:0; color:var(--text-muted); transition:opacity .12s; }
  .ticket-title:hover .link-ico { opacity:1; }

  .ticket-tags { display:flex; flex-wrap:wrap; gap:6px; }
  .pill { display:inline-flex; align-items:center; gap:5px; padding:3px 9px; font-size:11.5px; font-weight:500; border-radius:999px; border:1px solid var(--border); background:var(--bg-elevated); color:var(--text-dim); max-width:100%; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .pill .i-lucide-folder-git-2, .pill .i-lucide-git-branch { font-size:13px; }
  .pill.priority { color:var(--text-muted); }
  .pill.missing { color:var(--text-muted); border-style:dashed; }
  .pill.status-blocked { color:var(--danger); border-color:color-mix(in srgb, var(--danger) 36%, transparent); background:color-mix(in srgb, var(--danger) 10%, transparent); }
  .pill.status-active { color:var(--accent); border-color:var(--accent-strong); background:var(--accent-subtle); }
  .pill.status-review { color:var(--info); border-color:color-mix(in srgb, var(--info) 36%, transparent); background:color-mix(in srgb, var(--info) 10%, transparent); }
  .pill.status-todo { color:var(--text-dim); }
  button.pill.worktree { color:var(--accent); border-color:var(--accent-strong); background:var(--accent-subtle); transition:filter .12s; }
  button.pill.worktree:hover:not(:disabled) { filter:brightness(1.12); }

  .ticket-actions { flex-shrink:0; display:flex; flex-direction:column; gap:6px; align-items:stretch; }
  .btn-create, .btn-analyze { flex-shrink:0; display:inline-flex; align-items:center; justify-content:center; gap:6px; padding:7px 12px; font-size:12.5px; font-weight:550; border-radius:var(--radius-md,6px); transition:background .12s, border-color .12s; }
  .btn-create { border:1px solid var(--accent-strong); background:var(--accent-subtle); color:var(--accent); }
  .btn-create:hover:not(:disabled) { background:color-mix(in srgb, var(--accent) 22%, transparent); }
  .btn-analyze { border:1px solid var(--border); background:var(--bg-elevated); color:var(--text-dim); }
  .btn-analyze:hover:not(:disabled) { color:var(--text); border-color:var(--border-strong); background:var(--surface-hover); }

  .tickets-empty { margin:24px 0; text-align:center; font-size:13px; color:var(--text-muted); }

  /* Priority tones */
  .tone-urgent { --tone:var(--danger); }
  .tone-high   { --tone:var(--warning); }
  .tone-medium { --tone:var(--accent); }
  .tone-low    { --tone:var(--info); }
  .tone-none   { --tone:var(--text-muted); }

  .spin { animation:tickets-spin 1s linear infinite; }
  @keyframes tickets-spin { to { transform:rotate(360deg); } }

  @media (max-width:620px) {
    .tickets-overlay { padding:8px; }
    .ticket-card { flex-direction:column; align-items:stretch; }
    .btn-create { align-self:flex-start; }
    .tickets-updated { margin-left:0; }
  }
</style>
