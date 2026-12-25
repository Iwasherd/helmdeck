// Changes panel (git change list). folders come from groupChanges();
// checked — paths marked for commit; selected — the path open in the diff.
// nested — the project is a plain folder and the changes come from checkouts one level down.
// commitMsg — commit message; allChecked/allIndeterminate — the "All" checkbox state.
export const changesStore = $state({
  folders: [], checked: [], selected: '',
  commitMsg: '', allChecked: false, allIndeterminate: false,
  gitBusy: false, nested: false,
});
