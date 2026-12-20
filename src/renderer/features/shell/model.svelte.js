// Shell state: which workspace mode the rail has selected. The mode recomposes the panel
// + main area (chat / source-control / editor / review / debug). For now it drives the active rail icon and
// the side-panel tab; fuller per-mode layout recomposition lands in later redesign steps.
export const shell = $state({ mode: 'chat' }); // 'chat' | 'git' | 'editor' | 'review' | 'debug'
