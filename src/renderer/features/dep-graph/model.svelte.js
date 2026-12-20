// Dependency graph (Cytoscape). data: {nodes,edges,changedCount}. onOpenFile(id).
export const depGraphStore = $state({
  open: false,
  loading: false,
  error: '',
  empty: false,
  data: null,
  stats: '',
  onOpenFile: null,
});
