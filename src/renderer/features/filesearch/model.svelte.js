// ViewModel for Search Everywhere (Ctrl+P). `results` is the flattened keyboard order.
export const fsStore = $state({
  open: false,
  scope: 'all',
  query: '',
  sections: [],
  results: [],
  selected: 0,
  loading: false,
});
