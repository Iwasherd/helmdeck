<!-- "Attach files" browser. props: onAttach(paths).
     Design surface: .modal + .dlg-search + recent chips + .path-crumb + .filelist. -->
<script>
  import { attachStore } from './model.svelte.js';
  import { navigate, toggleSelect, closeAttach, onAttachQuery, isAttachableFile, fileIcon } from './attach.js';

  let { onAttach = () => {} } = $props();

  // Dirs + regular files, honoring "show hidden" and the in-folder search query.
  let visible = $derived(
    attachStore.entries
      .filter((e) => attachStore.showHidden || !e.name.startsWith('.'))
      .filter((e) => e.isDir || isAttachableFile(e.name))
      .filter((e) => {
        const q = attachStore.query.trim().toLowerCase();
        return !q || e.name.toLowerCase().includes(q);
      })
      .sort((a, b) => (b.mtimeMs || 0) - (a.mtimeMs || 0) || a.name.localeCompare(b.name)),
  );

  // Clickable breadcrumb segments built from the current absolute path.
  let segments = $derived(buildSegments(attachStore.current));
  function buildSegments(path) {
    const segs = [{ label: '/', path: '/' }];
    let acc = '';
    for (const part of path.split('/').filter(Boolean)) { acc += '/' + part; segs.push({ label: part, path: acc }); }
    return segs;
  }

  function baseName(p) { const parts = p.split('/').filter(Boolean); return parts[parts.length - 1] || p; }

  function attach() { const sel = [...attachStore.selected]; closeAttach(); onAttach(sel); }
  function attachOne(path) { closeAttach(); onAttach([path]); } // double-click → attach immediately
  function onRowClick(e) { if (e.isDir) navigate(e.path); else toggleSelect(e.path); }
  function onRowDbl(e) { if (e.isDir) navigate(e.path); else attachOne(e.path); }
</script>

{#if attachStore.open}
  <div class="at-overlay">
    <button type="button" class="ov-scrim" aria-label="Close attach dialog" onclick={closeAttach}></button>
    <div class="modal at-modal" role="dialog" aria-label="Attach files">
      <div class="modal-h">
        <span class="i i-lucide-paperclip"></span>
        <span class="modal-title">Attach files</span>
      </div>

      <div class="modal-body">
        <label class="dlg-search">
          <span class="i i-lucide-search"></span>
          <input
            type="text"
            placeholder="Search this folder…"
            value={attachStore.query}
            oninput={(ev) => onAttachQuery(ev.currentTarget.value)}
          />
        </label>

        {#if attachStore.recent.length}
          <div class="at-recent">
            {#each attachStore.recent as r (r)}
              <button class="at-chip {r === attachStore.current ? 'cur' : ''}" onclick={() => navigate(r)} title={r}>
                <span class="i i-lucide-clock-3"></span>{baseName(r)}
              </button>
            {/each}
          </div>
        {/if}

        <div class="path-crumb">
          {#each segments as s, i (s.path)}
            {#if i > 0}<span class="sep">/</span>{/if}
            <button type="button" class="seg {i === segments.length - 1 ? 'cur' : ''}" onclick={() => navigate(s.path)}>{s.label}</button>
          {/each}
        </div>

        <div class="filelist at-list">
          {#each visible as e (e.path)}
            <button
              type="button"
              class="filerow {!e.isDir && attachStore.selected.includes(e.path) ? 'sel' : ''}"
              onclick={() => onRowClick(e)}
              ondblclick={() => onRowDbl(e)}
            >
              {#if e.isDir}
                <span class="i i-lucide-folder"></span>
              {:else}
                <span class="i {fileIcon(e.name)}"></span>
              {/if}
              <span class="at-name">{e.name}</span>
              {#if !e.isDir && attachStore.selected.includes(e.path)}
                <span class="i i-lucide-check at-tick"></span>
              {/if}
            </button>
          {:else}
            <div class="at-empty">{attachStore.query ? 'No matches in this folder' : 'No files here'}</div>
          {/each}
        </div>

        <button
          type="button"
          class="check at-hidden {attachStore.showHidden ? 'on' : ''}"
          onclick={() => (attachStore.showHidden = !attachStore.showHidden)}
        >
          <span class="box"><span class="i i-lucide-check"></span></span>
          Show hidden
        </button>
      </div>

      <div class="modal-foot">
        <span class="at-count">{attachStore.selected.length ? `${attachStore.selected.length} selected` : 'Double-click to attach'}</span>
        <div class="at-spacer"></div>
        <button class="btn" onclick={closeAttach}>Cancel</button>
        <button class="btn-primary" onclick={attach} disabled={!attachStore.selected.length}>Attach</button>
      </div>
    </div>
  </div>
{/if}
