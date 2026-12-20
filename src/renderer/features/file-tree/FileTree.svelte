<!-- File tree (Stage F): root container. renderTreeRoot in app.js loads
     treeStore.root; nodes are drawn by the recursive FileTreeNode. Provides #file-tree (CSS).
     props are passed down to nodes: onOpenFile, onContextMenu, loadDir, onToggleDir. -->
<script>
  import { treeStore } from './model.svelte.js';
  import FileTreeNode from './FileTreeNode.svelte';
  let { onOpenFile = () => {}, onContextMenu = () => {}, loadDir = () => {}, onToggleDir = () => {} } = $props();
</script>

<div id="file-tree">
  {#if treeStore.error}
    <div class="tree-row">⚠ {treeStore.error}</div>
  {:else}
    {#each treeStore.root as entry (entry.path)}
      <FileTreeNode {entry} {onOpenFile} {onContextMenu} {loadDir} {onToggleDir} />
    {/each}
  {/if}
</div>
