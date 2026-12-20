<!-- Reusable managed-library list: items with a primary action + optional edit, an optional
     leading "default" row with active-selection, and an optional import footer.
     Used by the prompt and agent menus. `kind` drives the structural class prefix
     (prompt-* / agent-*) so existing CSS and tests stay valid.
     props: kind, items, activeId (undefined = no active behavior), defaultRow {name,desc},
            emptyText, importText, primaryTitle, onPrimary(item|null), onEdit(item)|null, onImport(). -->
<script>
  let {
    kind = 'prompt',
    items = [],
    activeId,
    defaultRow = null,
    emptyText = 'Nothing yet.',
    importText = null,
    primaryTitle = '',
    onPrimary = () => {},
    onEdit = null,
    onImport = () => {},
  } = $props();

  const short = (it) => it.desc || (it.body || '').slice(0, 80);
  let hasActive = $derived(activeId !== undefined);
</script>

<ul id="{kind}s-list">
  {#if defaultRow}
    <li class="{kind}-row" class:active={hasActive && activeId == null}>
      <button type="button" class="{kind}-main" onclick={() => onPrimary(null)}>
        <div class="{kind}-name">{defaultRow.name}</div>
        <div class="{kind}-desc">{defaultRow.desc}</div>
      </button>
    </li>
  {/if}

  {#if !items.length}
    <li class="prompts-empty">{emptyText}</li>
  {/if}

  {#each items as it (it.id)}
    <li class="{kind}-row" class:active={hasActive && it.id === activeId}>
      <button type="button" class="{kind}-main" title={primaryTitle} onclick={() => onPrimary(it)}>
        <div class="{kind}-name">{it.name}{#if it.source === 'github'} <span class="prompt-src">github</span>{/if}{#if hasActive && it.id === activeId} <span class="agent-on">active</span>{/if}</div>
        <div class="{kind}-desc">{short(it)}</div>
      </button>
      {#if onEdit}
        <button class="prompt-edit" title="Edit" onclick={(e) => { e.stopPropagation(); onEdit(it); }}>✎</button>
      {/if}
    </li>
  {/each}

  {#if importText}
    <li>
      <button type="button" class="prompts-import" onclick={(e) => { e.stopPropagation(); onImport(); }}>{importText}</button>
    </li>
  {/if}
</ul>
