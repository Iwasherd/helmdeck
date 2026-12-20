export const mergeRequestsStore = $state({
  open: false, projectName: '', dir: '', scope: 'authored', state: 'opened',
  loading: false, error: '', data: null,
  // Drill-in view of one MR: { item, loading, error, data: { mr, discussions } }.
  detail: null,
  busy: '', // reviewer id being re-requested or discussion id being replied to
});
