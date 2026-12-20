// Knowledge base manager (two-pane: list + entry form).
// entries: [{id,title,scope,tags,snippet}]; editing: the open entry or null.
export const kbStore = $state({
  open: false,
  entries: [],
  editing: null,
  collections: ['default'],
  collection: 'default',
  search: '',
  autoInject: true,
  warmBusy: false,
  warmLabel: 'Warm',
  graphOpen: false,
  graphStats: '',
  graphLoading: false,
  graphError: '',
  graphClusters: [],
});
