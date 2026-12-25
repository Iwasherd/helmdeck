// Left side panel (Files / Changes / Tasks tabs). tab — active tab; tabsVisible — show the tab
// row (active project in a git repo); treeVisible — the file tree is loaded for the
// active project; changesCount — changed-file badge; commitCount/addCount/delCount —
// the commit-head summary. App.svelte reads these reactively; app.js writes them.
export const sidePanel = $state({
  tab: 'files',
  tabsVisible: false,
  treeVisible: false,
  changesCount: 0,
  commitCount: '',
  addCount: 0,
  delCount: 0,
});
