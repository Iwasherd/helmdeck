const EMPTY_DASHBOARD = {
  summary: {}, projects: [], models: [], tools: [], days: [], history: [], historyHasMore: false, current: null,
};

export const usageStore = $state({
  open: false,
  loading: false,
  error: '',
  limitNotice: '',
  range: '7',
  projectId: '',
  engine: '',
  dashboard: EMPTY_DASHBOARD,
  limits: null,
  liveByProject: {},
  selectedTurnId: '',
  details: null,
});

export function emptyUsageDashboard() { return EMPTY_DASHBOARD; }
