<!-- File tree node (Stage F, recursive). Expansion/selection/decoration come from treeStore.
     Children are loaded lazily (loadDir) on expansion; this also restores expansion on
     re-render. The tree-* classes are for the global CSS.
     props: entry{name,path,isDir}, onOpenFile(path), onContextMenu(e,entry),
            loadDir(path), onToggleDir(rel,expanded). -->
<script>
  import { treeStore } from './model.svelte.js';
  import Self from './FileTreeNode.svelte';

  let { entry, onOpenFile = () => {}, onContextMenu = () => {}, loadDir = () => {}, onToggleDir = () => {} } = $props();

  const rel = $derived(entry.path.slice(treeStore.rootPath.length + 1));
  const expanded = $derived(!!treeStore.expanded[rel]);
  const children = $derived(treeStore.cache[entry.path]); // undefined|null(loading)|{error}|entries[]
  const selected = $derived(!entry.isDir && treeStore.selected === entry.path);
  const decoration = $derived(
    entry.isDir
      ? (treeStore.changed.some((p) => p.startsWith(rel + '/')) ? 'git-dir' : '')
      : (treeStore.changed.includes(rel) ? 'git-mod' : ''),
  );

  // Lazily load children on expansion (or on automatic expansion restore).
  $effect(() => {
    if (entry.isDir && expanded && treeStore.cache[entry.path] === undefined) loadDir(entry.path);
  });

  function toggle() {
    if (entry.isDir) {
      const next = !expanded;
      treeStore.expanded[rel] = next;
      onToggleDir(rel, next, entry.path);
    } else {
      treeStore.selected = entry.path;
      onOpenFile(entry.path);
    }
  }
</script>

<div class="tree-node">
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="tree-row {entry.name.startsWith('.') ? 'dotfile' : ''} {decoration} {selected ? 'selected' : ''}"
       data-rel={rel}
       onclick={toggle}
       oncontextmenu={(e) => { e.preventDefault(); e.stopPropagation(); onContextMenu(e, entry); }}>
    {#if entry.isDir}
      {#if expanded}
        <span class="twisty i-lucide-chevron-down"></span>
        <span class="icon i-lucide-folder-open"></span>
      {:else}
        <span class="twisty i-lucide-chevron-right"></span>
        <span class="icon i-lucide-folder"></span>
      {/if}
    {:else}
      <span class="twisty"></span>
      <span class="icon i-lucide-file"></span>
    {/if}
    <span class="label">{entry.name}</span>
  </div>
  {#if entry.isDir && expanded}
    <div class="tree-children">
      {#if children && children.error}
        <div class="tree-row"><span class="i-lucide-triangle-alert"></span> {children.error}</div>
      {:else if Array.isArray(children)}
        {#each children as child (child.path)}
          <Self entry={child} {onOpenFile} {onContextMenu} {loadDir} {onToggleDir} />
        {/each}
      {/if}
    </div>
  {/if}
</div>
