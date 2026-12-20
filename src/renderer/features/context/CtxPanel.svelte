<!-- Context inspector body (Stage F). Popover positioning and data fetching stay
     in app.js (renderCtxPanel fills ctxPanelStore via buildCtxBreakdown); here
     only the sections are rendered. Keeps the ctxp-* classes for the global CSS.
     props: onAction(type, payload) — unpin|edit-memory|exclude|compact|manage-env|manage-mcp. -->
<script>
  import { ctxPanelStore } from './model.svelte.js';
  import { fmtTok } from '../../lib/format.js';

  let { onAction = () => {} } = $props();
  const b = $derived(ctxPanelStore.breakdown);
  const hasWindow = $derived(b && Number(b.win || 0) > 1000);
  const pct = $derived(b && hasWindow ? Math.round(Math.max(0, (b.used || 0) / b.win) * 100) : 0);
  const cappedPct = $derived(Math.max(0, Math.min(100, pct || 0)));
  const level = $derived(!hasWindow ? 'unknown' : pct >= 90 ? 'crit' : pct >= 70 ? 'warn' : 'ok');
  const status = $derived(!b?.measured
    ? 'Waiting for usage'
    : !hasWindow
      ? 'Measured, window unknown'
      : pct > 100
        ? 'Over reported window'
        : pct >= 90
          ? 'Critical'
          : pct >= 70
            ? 'High'
            : 'Healthy');
  const windowLabel = $derived(hasWindow ? fmtTok(b.win) : 'Unknown');
  const measuredLabel = $derived(b?.measured ? 'Engine measured' : 'No measurement yet');
  const sectionShare = (tokens) => (b?.used ? Math.max(0, Math.min(100, Math.round((tokens || 0) / b.used * 100))) : 0);
</script>

{#snippet rowIcon(icon)}
  {#if icon === 'i-lucide-pin'}<span class="ctxp-row-ico i-lucide-pin" aria-hidden="true"></span>
  {:else if icon === 'i-lucide-book-open'}<span class="ctxp-row-ico i-lucide-book-open" aria-hidden="true"></span>
  {:else if icon === 'i-lucide-file-text'}<span class="ctxp-row-ico i-lucide-file-text" aria-hidden="true"></span>
  {:else if icon === 'i-lucide-message-square-text'}<span class="ctxp-row-ico i-lucide-message-square-text" aria-hidden="true"></span>
  {:else if icon === 'i-lucide-wrench'}<span class="ctxp-row-ico i-lucide-wrench" aria-hidden="true"></span>
  {:else if icon === 'i-lucide-plug'}<span class="ctxp-row-ico i-lucide-plug" aria-hidden="true"></span>
  {:else}<span class="ctxp-row-ico i-lucide-sparkles" aria-hidden="true"></span>{/if}
{/snippet}

{#snippet actionIcon(icon)}
  {#if icon === 'i-lucide-pin-off'}<span class="i-lucide-pin-off" aria-hidden="true"></span>
  {:else if icon === 'i-lucide-pencil'}<span class="i-lucide-pencil" aria-hidden="true"></span>
  {:else if icon === 'i-lucide-eye-off'}<span class="i-lucide-eye-off" aria-hidden="true"></span>
  {:else if icon === 'i-lucide-shrink'}<span class="i-lucide-shrink" aria-hidden="true"></span>
  {:else if icon === 'i-lucide-settings-2'}<span class="i-lucide-settings-2" aria-hidden="true"></span>{/if}
{/snippet}

{#snippet row(icon, label, sub, tokens, share, act)}
  <div class="ctxp-row">
    {@render rowIcon(icon)}
    <div class="ctxp-row-main">
      <div class="ctxp-row-label">{label}</div>
      {#if sub}<div class="ctxp-row-sub">{sub}</div>{/if}
      {#if share > 0}<div class="ctxp-row-bar"><i style="width:{share}%"></i></div>{/if}
    </div>
    {#if tokens != null}<div class="ctxp-row-tok">~{fmtTok(tokens)}</div>{/if}
    {#if act}
      <button class="ctxp-row-act" title={act.title || ''} onclick={act.onClick}>
        {#if act.icon}{@render actionIcon(act.icon)}{/if}
        <span>{act.label}</span>
      </button>
    {/if}
  </div>
{/snippet}

{#snippet section(title, extra, body)}
  <div class="ctxp-sec"><span>{title}</span>{#if extra}<span class="ctxp-sec-x">{extra}</span>{/if}</div>
  <div class="ctxp-list">{@render body()}</div>
{/snippet}

{#if !ctxPanelStore.hasProject}
  <div class="ctxp-empty">No project</div>
{:else if ctxPanelStore.loading || !b}
  <div class="ctxp-empty">Loading…</div>
{:else}
  <div class="ctxp-hero {level}">
    {#if b.measured}
      <div class="ctxp-hero-top">
        <div>
          <div class="ctxp-kicker">{measuredLabel}</div>
          <div class="ctxp-total-num">{fmtTok(b.used)}</div>
        </div>
        <div class="ctxp-status">{status}</div>
      </div>
      <div class="ctxp-total-bar" aria-hidden="true"><i style="width:{cappedPct}%"></i></div>
      <div class="ctxp-total-meta">
        <span>Window {windowLabel}</span>
        {#if hasWindow}<span>{pct}% used</span>{:else}<span>percent unavailable</span>{/if}
        {#if b.model}<span>{b.model}</span>{/if}
      </div>
    {:else}
      <div class="ctxp-hero-top">
        <div>
          <div class="ctxp-kicker">Context meter</div>
          <div class="ctxp-total-num">No measured context</div>
        </div>
        <div class="ctxp-status unknown">Idle</div>
      </div>
      <div class="ctxp-total-meta">{b.model ? `Model: ${b.model}` : 'Send a message to collect engine usage.'}</div>
    {/if}
  </div>

  <div class="ctxp-stats">
    <div><span>Files</span><strong>{b.files.length}</strong></div>
    <div><span>Pinned</span><strong>{b.pins.length}</strong></div>
    <div><span>Tools</span><strong>{b.toolCount}</strong></div>
  </div>
  <div class="ctxp-note">Top number is engine-reported current request usage. Rows below are Helmdeck estimates, so they explain shape, not exact billing.</div>

  {#snippet pinnedBody()}
    {#if !b.pins.length}
      {@render row('i-lucide-pin', 'Nothing pinned', 'right-click a file, then Pin to context', null, 0, null)}
    {:else}
      {#each b.pins as p (p.rel)}
        {@render row('i-lucide-pin', p.name, p.dir, p.tokens, sectionShare(p.tokens), { label: 'Unpin', icon: 'i-lucide-pin-off', title: p.rel, onClick: () => onAction('unpin', p.rel) })}
      {/each}
    {/if}
  {/snippet}
  {@render section('Pinned files', b.pins.length ? `${b.pins.length} · ~${fmtTok(b.pinTokens)}` : 'none', pinnedBody)}

  {#snippet memBody()}
    {#if !b.memory.length}
      {@render row('i-lucide-book-open', 'No CLAUDE.md / AGENTS.md found', '', null, 0, null)}
    {:else}
      {#each b.memory as m (m.path)}
        {@render row('i-lucide-book-open', m.label, m.scope, m.tokens, sectionShare(m.tokens), { label: 'Edit', icon: 'i-lucide-pencil', title: m.path, onClick: () => onAction('edit-memory', m.path) })}
      {/each}
    {/if}
  {/snippet}
  {@render section('Memory & instructions', b.memory.length ? `~${fmtTok(b.memTokens)}` : 'none', memBody)}

  {#snippet filesBody()}
    {#if !b.files.length}
      {@render row('i-lucide-file-text', 'No files read yet this session', '', null, 0, null)}
    {:else}
      {#each b.files as f (f.path)}
        {@render row('i-lucide-file-text', f.name, f.dir, f.tokens, sectionShare(f.tokens), { label: 'Exclude', icon: 'i-lucide-eye-off', title: 'Hide from the model (deny rules)', onClick: () => onAction('exclude', f.rel) })}
      {/each}
    {/if}
  {/snippet}
  {@render section('Files in session', b.files.length ? `${b.files.length} · ~${fmtTok(b.fileTokens)}` : 'none', filesBody)}

  {#snippet restBody()}
    {#if b.used}
      {@render row('i-lucide-message-square-text', 'Conversation, system prompt, tool defs', 'everything not listed above', b.restTokens, sectionShare(b.restTokens), { label: 'Compact', icon: 'i-lucide-shrink', title: 'Compress the conversation (/compact)', onClick: () => onAction('compact') })}
    {:else}
      {@render row('i-lucide-message-square-text', 'No measured context yet', 'send a message first', null, 0, null)}
    {/if}
  {/snippet}
  {@render section('Conversation & system', b.used ? `~${fmtTok(b.restTokens)}` : '', restBody)}

  {#snippet sysBody()}
    {@render row('i-lucide-wrench', 'Tools available', `${b.toolCount} tools`, null, 0, { label: 'Manage', icon: 'i-lucide-settings-2', onClick: () => onAction('manage-env') })}
    {@render row('i-lucide-plug', 'MCP servers', 'connected integrations', null, 0, { label: 'Manage', icon: 'i-lucide-settings-2', onClick: () => onAction('manage-mcp') })}
    {@render row('i-lucide-sparkles', 'Skills', `${b.skillCount} skills`, null, 0, { label: 'Manage', icon: 'i-lucide-settings-2', onClick: () => onAction('manage-env') })}
  {/snippet}
  {@render section('Tools, MCP & skills', '', sysBody)}

  <div class="ctxp-actions">
    <button class="ctxp-compact" onclick={() => onAction('compact')}>
      <span class="i-lucide-shrink" aria-hidden="true"></span>
      <span>Compact context now</span>
    </button>
  </div>
{/if}
