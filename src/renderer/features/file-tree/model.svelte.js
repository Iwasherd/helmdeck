// File tree (recursive, lazy). root — root children; cache: dirPath->entries[]
// (null=loading, {error}=failed); expanded: rel->bool; changed — changed paths
// (git decoration); selected — selected file (abs).
export const treeStore = $state({
  name: '', rootPath: '', root: [], error: '',
  cache: {}, expanded: {}, changed: [], selected: '',
});
