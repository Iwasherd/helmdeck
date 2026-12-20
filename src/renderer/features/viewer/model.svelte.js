// Viewer chrome state (reactive). ViewerColumn.svelte renders tabs/path/save-status/preview
// from this; the Monaco editor itself stays imperative (mounted into #viewer-editor).
// mode: 'editor' (Monaco) | 'image' | 'pdf' | 'audio' | 'video' | 'binary'.
export const viewerStore = $state({
  path: '',
  saveStatus: '',
  tabs: [],
  activeTab: null,
  mode: 'editor',
  preview: null,
  binary: null,
});
