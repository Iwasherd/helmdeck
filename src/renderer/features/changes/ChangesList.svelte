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
  let collapsed = $state({}); // repo → hidden
  // Changes of a plain project folder are grouped by the checkout that owns them.
  const repos = $derived.by(() => {
    const byRepo = new Map();
    for (const f of changesStore.folders) {
      const repo = f.repo || '';
      if (!byRepo.has(repo)) byRepo.set(repo, { repo, branch: f.branch || '', folders: [], items: [] });
      byRepo.get(repo).folders.push(f);
      byRepo.get(repo).items.push(...f.items);
    }
    return [...byRepo.values()];
  });
  // indeterminate can only be set from JS (there is no HTML attribute), via an action.
  function indet(node, v) { node.indeterminate = v; return { update(x) { node.indeterminate = x; } }; }
</script>

<ul id="changes-list">
  {#if !changesStore.folders.length}
    <li class="empty">No changes</li>
  {:else}
    {#each repos as r (r.repo)}
      {#if r.repo}
        {@const allOn = r.items.every((it) => has(it.path))}
        {@const someOn = r.items.some((it) => has(it.path))}
        <li class="ch-repo">
          <input type="checkbox" class="ch-box" checked={allOn} use:indet={!allOn && someOn} aria-label={`Select all files in ${r.repo}`}
                 onclick={(e) => onToggleFolder(r.items.map((it) => it.path), e.currentTarget.checked)} />
          <button class="ch-repo-toggle" aria-expanded={!collapsed[r.repo]} onclick={() => { collapsed[r.repo] = !collapsed[r.repo]; }}>
            <span class={collapsed[r.repo] ? 'i-lucide-chevron-right' : 'i-lucide-chevron-down'}></span>
            <span class="ch-repo-name">{r.repo}</span>
            <span class="ch-repo-branch" title={r.branch}>{r.branch}</span>
            <span class="ch-repo-count">{r.items.length}</span>
          </button>
        </li>
      {/if}
      {#each collapsed[r.repo] ? [] : r.folders as f (f.folder)}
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
    {/each}
  {/if}
</ul>
