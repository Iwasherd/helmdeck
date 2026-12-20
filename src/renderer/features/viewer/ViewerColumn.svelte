<!-- File viewer column. Pure Svelte chrome (path / save-status / tabs / previews) reading
     viewerStore + layout; #viewer-editor stays as the Monaco mount target (imperative).
     props: onOpenTab(path), onCloseTab(path), onClose(), onOpenExternal(path). -->
<script>
  import { layout } from '../layout/model.svelte.js';
  import { restoreColumnWidth } from '../layout/column-resize.js';
  import { viewerStore } from './model.svelte.js';
  import { formatFileSize } from '../../../shared/file-types.js';
  let { onOpenTab = () => {}, onCloseTab = () => {}, onClose = () => {}, onOpenExternal = () => {} } = $props();
  const baseName = (p) => p.slice(p.lastIndexOf('/') + 1);
  const dataUrl = (preview) => `data:${preview.mediaType};base64,${preview.data}`;
  let zoom = $state(1);
  let lastPreviewPath = '';
  $effect(() => {
    const path = viewerStore.preview?.path || '';
    if (path !== lastPreviewPath) {
      lastPreviewPath = path;
      zoom = 1;
    }
  });
</script>

<aside id="col-viewer" hidden={!layout.viewer} use:restoreColumnWidth={'col-viewer'}>
  <header>
    <span id="viewer-path">{viewerStore.path}</span>
    <span id="save-btn" title="Autosave status" hidden={!viewerStore.saveStatus}>{viewerStore.saveStatus}</span>
    <button id="viewer-close" title="Close" onclick={onClose}><span class="i-lucide-x"></span></button>
  </header>

  <div id="viewer-tabs" hidden={!viewerStore.tabs.length}>
    {#each viewerStore.tabs as path (path)}
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <div class="vtab {path === viewerStore.activeTab ? 'active' : ''}">
        <span class="vtab-name" title={path} onclick={() => onOpenTab(path)}>{baseName(path)}</span>
        <button class="vtab-x" onclick={(e) => { e.stopPropagation(); onCloseTab(path); }}>✕</button>
      </div>
    {/each}
  </div>

  {#if viewerStore.mode === 'image' && viewerStore.preview}
    <div class="file-preview image-preview">
      <div class="preview-toolbar">
        <span>{formatFileSize(viewerStore.preview.size)}</span>
        <span class="preview-spacer"></span>
        <button title="Zoom out" aria-label="Zoom out" onclick={() => (zoom = Math.max(.25, zoom - .25))}><span class="i-lucide-zoom-out"></span></button>
        <button class="zoom-value" title="Reset zoom" onclick={() => (zoom = 1)}>{Math.round(zoom * 100)}%</button>
        <button title="Zoom in" aria-label="Zoom in" onclick={() => (zoom = Math.min(4, zoom + .25))}><span class="i-lucide-zoom-in"></span></button>
        <button title="Open in default app" aria-label="Open in default app" onclick={() => onOpenExternal(viewerStore.preview.path)}><span class="i-lucide-external-link"></span></button>
      </div>
      <div class="image-stage">
        <img alt={viewerStore.preview.name} src={dataUrl(viewerStore.preview)} style={`zoom:${zoom};`} />
      </div>
    </div>
  {:else if viewerStore.mode === 'pdf' && viewerStore.preview}
    <div class="file-preview document-preview">
      <div class="preview-toolbar">
        <span>PDF · {formatFileSize(viewerStore.preview.size)}</span>
        <span class="preview-spacer"></span>
        <button title="Open in default app" aria-label="Open in default app" onclick={() => onOpenExternal(viewerStore.preview.path)}><span class="i-lucide-external-link"></span></button>
      </div>
      <embed title={viewerStore.preview.name} src={dataUrl(viewerStore.preview)} type="application/pdf" />
    </div>
  {:else if (viewerStore.mode === 'audio' || viewerStore.mode === 'video') && viewerStore.preview}
    <div class="file-preview media-preview">
      {#if viewerStore.mode === 'audio'}
        <div class="media-icon i-lucide-audio-lines"></div>
        <audio controls src={dataUrl(viewerStore.preview)}></audio>
      {:else}
        <!-- Local developer clips do not necessarily have a captions sidecar. -->
        <!-- svelte-ignore a11y_media_has_caption -->
        <video controls src={dataUrl(viewerStore.preview)}></video>
      {/if}
      <div class="binfile-title">{viewerStore.preview.name}</div>
      <div class="binfile-meta">{formatFileSize(viewerStore.preview.size)}</div>
      <button class="binfile-open" onclick={() => onOpenExternal(viewerStore.preview.path)}><span class="i-lucide-external-link"></span>Open in default app</button>
    </div>
  {:else if viewerStore.mode === 'binary' && viewerStore.binary}
    <div class="binfile">
      {#if viewerStore.binary.tooLarge}
        <div class="binfile-icon i-lucide-package"></div>
      {:else}
        <div class="binfile-icon i-lucide-file"></div>
      {/if}
      <div class="binfile-title">{viewerStore.binary.name}</div>
      <div class="binfile-meta">{viewerStore.binary.meta}</div>
      <button class="binfile-open" onclick={() => onOpenExternal(viewerStore.binary.path)}><span class="i-lucide-external-link"></span>Open in default app</button>
    </div>
  {/if}

  <div id="viewer-editor" hidden={viewerStore.mode !== 'editor'}></div>
</aside>
