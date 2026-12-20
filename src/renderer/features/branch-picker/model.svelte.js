// ViewModel for the branch picker (worktree branch selection).
// local/remote: [{name, ts, email}]; recent: my recent local branches; taken: branch names
// that already have a worktree.
export const branchPickerStore = $state({
  open: false, local: [], remote: [], recent: [], taken: [], query: '', tab: 'local',
});
