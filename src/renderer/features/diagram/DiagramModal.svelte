<script>
  // Diagram modal chrome (bar, change-notes list, node popover) — reactive from
  // diagramStore. The #diagram-stage/#diagram-canvas pair is the vendor target the
  // mermaid SVG renders into (driven imperatively by diagram.js); kept as plain divs.
  import { diagramStore } from './model.svelte.js';
  import { closeDiagram, zoomIn, zoomOut, resetZoom, applyDiagramViaAgent,
           deleteComment, saveNote, closeNodePopover } from './diagram.js';

  let noteText = $state('');
  let inputEl = $state(null);

  // Reset + focus the note field whenever the popover opens.
  $effect(() => {
    if (diagramStore.popover.open) {
      noteText = '';
      const el = inputEl;
      if (el) setTimeout(() => el.focus(), 30);
    }
  });

  function doSave() { saveNote(noteText.trim()); }
  function onNoteKeydown(e) {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); doSave(); }
    if (e.key === 'Escape') { e.preventDefault(); closeNodePopover(); }
  }
</script>

<div id="diagram-modal" hidden={!diagramStore.open}>
  <div id="diagram-bar">
    <span id="diagram-title">{diagramStore.title}</span>
    <span class="dg-hint">Click a node to add a change note</span>
    <button id="diagram-zoom-out" title="Zoom out" onclick={zoomOut}>−</button>
    <button id="diagram-zoom-in" title="Zoom in" onclick={zoomIn}><span class="i-lucide-plus"></span></button>
    <button id="diagram-reset" title="Reset zoom" onclick={resetZoom}>⟲</button>
    <button id="diagram-apply" class="primary" title="Send your notes to the agent" onclick={applyDiagramViaAgent}>✦ Apply via agent</button>
    <button id="diagram-close" title="Close (Esc)" onclick={closeDiagram}><span class="i-lucide-x"></span></button>
  </div>
  <div id="diagram-main">
    <div id="diagram-stage"><div id="diagram-canvas"></div></div>
    <aside id="diagram-side">
      <div id="diagram-side-head">Change notes</div>
      <ul id="diagram-comments">
        {#if !diagramStore.comments.length}
          <li class="dg-empty">No notes yet. Click a node to add a change note.</li>
        {:else}
          {#each diagramStore.comments as c, i}
            <li class="dg-comment">
              <div class="dgc-node">{c.label}{#if c.ref}<span class="np-ref">{c.ref}</span>{/if}</div>
              <div class="dgc-text">{c.text}</div>
              <button class="dgc-del" onclick={() => deleteComment(i)}>✕</button>
            </li>
          {/each}
        {/if}
      </ul>
    </aside>
  </div>
  <div id="node-popover" hidden={!diagramStore.popover.open}
       style="left:{diagramStore.popover.x}px; top:{diagramStore.popover.y}px">
    <div id="np-target"><b>{diagramStore.popover.label}</b>{#if diagramStore.popover.ref}<span class="np-ref">{diagramStore.popover.ref}</span>{/if}</div>
    <textarea id="np-input" rows="3" bind:this={inputEl} bind:value={noteText} onkeydown={onNoteKeydown}
              placeholder="What should change here? (e.g. add validation, split this step…)"></textarea>
    <div id="np-actions">
      <button id="np-cancel" onclick={closeNodePopover}>Cancel</button>
      <button id="np-save" class="primary" onclick={doSave}>Add note</button>
    </div>
  </div>
</div>
