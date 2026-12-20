<!-- Pending attachments + large-paste pills above the composer. Pure Svelte: reads the
     reactive composerStore, calls back to remove. props: onRemoveAttachment(i), onRemovePaste(i).
     Paste pills show a live preview of what was pasted (char count, not lines) and expand to the
     full text on click. -->
<script>
  import { composerStore } from './model.svelte.js';
  import { fileIconForKind, formatFileSize } from '../../../shared/file-types.js';
  let { onRemoveAttachment = () => {}, onRemovePaste = () => {} } = $props();

  let expanded = $state({}); // { [pasteId]: true }
  const toggle = (id) => { expanded = { ...expanded, [id]: !expanded[id] }; };
  const preview = (t) => t.replace(/\s+/g, ' ').trim().slice(0, 24);
  const fmtChars = (n) => (n >= 1000 ? (n / 1000).toFixed(n >= 10000 ? 0 : 1) + 'k' : String(n));
  const imgSrc = (a) => `data:${a.mediaType};base64,${a.data}`;
  const textPreview = (a) => String(a.text || '').replace(/\s+/g, ' ').trim().slice(0, 90);
</script>

{#if composerStore.attachments.length || composerStore.pastes.length}
  <div id="attachments">
    {#each composerStore.attachments as a, i (a.path)}
      {#if a.previewKind === 'image' && a.data}
        <span class="attach-chip image-chip">
          <img class="attach-thumb" alt="" src={imgSrc(a)} />
          {#if a.temp}<span class="attach-temp">temp</span>{/if}
          <span class="image-attach-foot">
            <span class="attach-name">{a.name}</span>
            <button class="detach-btn" aria-label="Detach screenshot" title="Detach screenshot" onclick={() => onRemoveAttachment(i)}>
              <span class="i-lucide-x"></span>
              Detach
            </button>
          </span>
        </span>
      {:else}
        <span class="attach-chip file-chip">
          <span class="file-attach-icon {fileIconForKind(a.previewKind)}"></span>
          <span class="file-attach-body">
            <span class="attach-name">{a.name}</span>
            <span class="file-attach-meta">{a.previewKind === 'text' && textPreview(a) ? textPreview(a) : formatFileSize(a.size)}</span>
          </span>
          {#if a.temp}<span class="attach-temp">temp</span>{/if}
          <button class="i-lucide-x" title="Remove attachment" aria-label="Remove attachment" onclick={() => onRemoveAttachment(i)}></button>
        </span>
      {/if}
    {/each}
    {#each composerStore.pastes as p, i (p.id)}
      <span class="attach-chip paste-chip" class:expanded={expanded[p.id]}>
        <span class="paste-row">
          <button class="paste-head" title={expanded[p.id] ? 'Collapse' : 'Expand pasted text'} onclick={() => toggle(p.id)}>
            <span class="i-lucide-clipboard"></span>
            <span class="paste-prev">{preview(p.text) || '(paste)'}</span>{#if !expanded[p.id] && p.text.length > 24}<span class="paste-ell">…</span>{/if}
            <span class="paste-meta">· {fmtChars(p.chars)} chars</span>
            {#if expanded[p.id]}<span class="i-lucide-chevron-up"></span>{:else}<span class="i-lucide-chevron-down"></span>{/if}
          </button>
          <button class="i-lucide-x paste-x" aria-label="Remove" onclick={(e) => { e.stopPropagation(); onRemovePaste(i); }}></button>
        </span>
        {#if expanded[p.id]}<pre class="paste-full">{p.text}</pre>{/if}
      </span>
    {/each}
  </div>
{/if}

<style>
  .image-chip {
    position: relative;
    flex-direction: column;
    align-items: stretch;
    gap: 6px;
    width: min(210px, calc(50vw - 28px));
    min-width: 150px;
    padding: 6px;
    max-width: none;
  }
  .file-chip {
    min-width: 180px;
    max-width: min(320px, calc(100vw - 40px));
    padding: 7px 8px;
    gap: 8px;
  }
  .file-attach-icon { width: 18px; height: 18px; color: var(--text-dim); flex: none; }
  .file-attach-body { min-width: 0; display: flex; flex: 1; flex-direction: column; gap: 2px; }
  .file-attach-meta {
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    color: var(--text-dim); font-size: 10.5px; line-height: 1.25;
  }
  .attach-thumb {
    width: 100%;
    height: 96px;
    object-fit: cover;
    border-radius: 5px;
    border: 1px solid var(--border);
    background: var(--bg-sunken, var(--bg));
  }
  .image-chip .attach-name {
    max-width: none;
  }
  .image-attach-foot {
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .detach-btn {
    flex: none;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: 24px;
    padding: 0 7px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--bg-elevated);
    color: var(--text-dim);
    cursor: pointer;
    font: inherit;
    font-size: 11px;
    font-weight: 650;
  }
  .detach-btn:hover {
    border-color: var(--red);
    color: var(--text);
  }
  .detach-btn > span {
    width: 12px;
    height: 12px;
  }
  .attach-name {
    min-width: 0;
    max-width: 150px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .attach-temp {
    padding: 1px 5px;
    border-radius: 999px;
    background: color-mix(in srgb, var(--bg-card) 86%, var(--accent) 14%);
    border: 1px solid color-mix(in srgb, var(--accent) 38%, transparent);
    color: var(--accent);
    font-size: 10px;
    text-transform: uppercase;
    letter-spacing: 0;
  }
  .image-chip .attach-temp {
    position: absolute;
    left: 10px;
    top: 10px;
  }
  .paste-chip.expanded { flex-direction: column; align-items: stretch; gap: 6px; max-width: 460px; }
  .paste-row { display: inline-flex; align-items: center; gap: 6px; min-width: 0; }
  .paste-head {
    display: inline-flex; align-items: center; gap: 6px; min-width: 0;
    background: none; border: none; padding: 0; margin: 0; font: inherit; color: inherit; cursor: pointer;
  }
  .paste-prev {
    font-family: var(--font-mono, monospace); opacity: .9;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 200px;
  }
  .paste-ell { opacity: .5; }
  .paste-meta { color: var(--text-dim); font-size: 11px; white-space: nowrap; flex: none; }
  .paste-head .i-lucide-chevron-up,
  .paste-head .i-lucide-chevron-down { width: 12px; height: 12px; opacity: .6; flex: none; }
  .paste-x { flex: none; }
  .paste-full {
    margin: 0; max-height: 220px; overflow: auto;
    white-space: pre-wrap; word-break: break-word;
    font-family: var(--font-mono, monospace); font-size: 11.5px; line-height: 1.5;
    background: var(--bg-sunken, var(--bg)); color: var(--text);
    border: 1px solid var(--border); border-radius: var(--radius-sm); padding: 8px 10px;
  }
</style>
