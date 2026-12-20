<!-- Git changes list (Stage F): folders + files with checkboxes and diff stats.
     The toolbar, commit-head (All/counts/stat) and commit-area stay in app.js; refreshChanges
     groups data via groupChanges() into changesStore. Rendered into #changes-list-mount,
     it provides <ul id="changes-list"> (ch-* classes are for the global CSS).
     props: onToggleFile(path,checked), onToggleFolder(paths,checked), onOpenDiff(change),
            onContextMenu(e,path). -->
<script>
  import { changesStore } from './model.svelte.js';
  let {
    onToggleFile = () => {}, onToggleFolder = () => {},
    onOpenDiff = () => {}, onContextMenu = () => {},
  } = $props();

  const has = (p) => changesStore.checked.includes(p);
  // indeterminate can only be set from JS (there is no HTML attribute), via an action.
  function indet(node, v) { node.indeterminate = v; return { update(x) { node.indeterminate = x; } }; }
</script>

<ul id="changes-list">
  {#if !changesStore.folders.length}
    <li class="empty">No changes</li>
  {:else}
    {#each changesStore.folders as f (f.folder)}
      {#if f.showHeader}
        {@const allOn = f.items.every((it) => has(it.path))}
        {@const someOn = f.items.some((it) => has(it.path))}
        <li class="ch-folder">
          <input type="checkbox" class="ch-box" checked={allOn} use:indet={!allOn && someOn}
                 onclick={(e) => { e.stopPropagation(); onToggleFolder(f.items.map((it) => it.path), e.currentTarget.checked); }} />
          <span class="ch-folder-name" title={f.folder}>{f.label}</span>
        </li>
      {/if}
      {#each f.items as it (it.path)}
        <!-- svelte-ignore a11y_click_events_have_key_events -->
        <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
        <li class="ch-file" class:selected={changesStore.selected === it.path}
            onclick={() => onOpenDiff(it)}
            oncontextmenu={(e) => { e.preventDefault(); onContextMenu(e, it.path); }}>
          <input type="checkbox" class="ch-box" checked={has(it.path)}
                 onclick={(e) => { e.stopPropagation(); onToggleFile(it.path, e.currentTarget.checked); }} />
          <span class="st {it.letter}" title={it.statusTitle}>{it.letter}</span>
          <span class="file" title={it.path}>{it.name}</span>
          {#if it.added || it.removed}
            <span class="ch-stat" title={`+${it.added} −${it.removed}`}>
              {#if it.added}<span class="ch-add">+{it.added}</span>{/if}
              {#if it.removed}<span class="ch-del">−{it.removed}</span>{/if}
            </span>
          {/if}
        </li>
      {/each}
    {/each}
  {/if}
</ul>
