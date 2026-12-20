// File diff modal (Changes -> click a file). hunks come from buildDiffView.
export const diffModal = $state({
  open: false, loading: false, empty: false,
  relPath: '', status: 'M', lang: '', add: 0, del: 0, hunks: [],
  semanticOpen: true, semanticLoading: false, semanticError: '',
  semanticReview: null, semanticFile: null, semanticEngine: '', semanticKnowledgeSources: [],
  semanticStale: false, semanticStaleReasons: [], semanticStartedAt: 0,
});
