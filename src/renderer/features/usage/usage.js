import deck from '../../shared/ipc/deck.js';
import { usageStore, emptyUsageDashboard } from './model.svelte.js';

let initialized = false;

export function formatTokens(value) {
  const amount = Number(value || 0);
  if (amount >= 1_000_000) return `${(amount / 1_000_000).toFixed(amount >= 10_000_000 ? 0 : 1)}m`;
  if (amount >= 1_000) return `${(amount / 1_000).toFixed(amount >= 100_000 ? 0 : 1)}k`;
  return String(Math.round(amount));
}

export function totalTokens(row = {}) {
  return Number(row.input_tokens ?? row.inputTokens ?? 0)
    + Number(row.output_tokens ?? row.outputTokens ?? 0)
    + Number(row.cache_read_tokens ?? row.cacheReadTokens ?? 0)
    + Number(row.cache_creation_tokens ?? row.cacheCreationTokens ?? 0);
}

export function cacheUsageStats(row = {}) {
  const hasAvailability = Object.prototype.hasOwnProperty.call(row, 'cache_metrics_calls');
  const measuredCalls = Number(row.cache_metrics_calls || 0);
  const missingCalls = Number(row.cache_metrics_missing_calls || 0);
  const read = Number(row.cache_measured_read_tokens ?? row.cache_read_tokens ?? 0);
  const fresh = Number(row.cache_measured_input_tokens ?? row.input_tokens ?? 0)
    + Number(row.cache_measured_creation_tokens ?? row.cache_creation_tokens ?? 0);
  const measuredTokens = read + fresh;
  const available = hasAvailability ? measuredCalls > 0 : measuredTokens > 0;
  return {
    available,
    measuredCalls,
    missingCalls,
    readTokens: read,
    rate: available && measuredTokens > 0 ? Math.round(read / measuredTokens * 100) : null,
    warming: available && measuredCalls > 0 && measuredCalls < 2,
  };
}

export function cacheDiagnosis(row = {}) {
  const cache = cacheUsageStats(row);
  if (!cache.available) return 'Cache reuse data is unavailable for this provider or range.';
  if (cache.warming) return 'Cache is warming up; more measured requests are needed.';
  if (cache.rate < 50) return 'Low cache reuse means more context is being rebuilt.';
  return 'Cache reuse is healthy. Reused context is cheaper, but every model call still rereads it and consumes limits.';
}

export function usageLimitNotice(status = null) {
  if (!status) return '';
  const providers = status.claude || status.codex
    ? [['Claude', status.claude], ['Codex', status.codex], ['Grok', status.grok]]
    : [['Claude', status]];
  return providers.flatMap(([name, provider]) => {
    const error = provider?.error;
    if (!provider || (!provider.stale && !error)) return [];
    const fetched = Number(provider.fetchedAt || 0);
    const sampled = fetched
      ? new Date(fetched).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })
      : 'no saved sample';
    const retryAt = Number(error?.retryAt || 0);
    const retry = retryAt ? ` Automatic retry after ${new Date(retryAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.` : '';
    const reason = Number(error?.status || 0) === 429
      ? `${name} rate-limited limit refreshes.`
      : `${name} live limits are temporarily unavailable.`;
    return [`${reason} Showing ${sampled === 'no saved sample' ? sampled : `the saved sample from ${sampled}`}.${retry}`];
  }).join(' ');
}

function shortWindow(minutes) {
  const value = Number(minutes || 0);
  if (value && value % 1_440 === 0) return `${value / 1_440}d`;
  if (value && value % 60 === 0) return `${value / 60}h`;
  return value ? `${value}m` : 'limit';
}

export function usageLimitWindows(status = null, engine = '') {
  if (!status) return [];
  const windows = [];
  const claude = status.claude || status;
  if (!engine || engine === 'claude') {
    windows.push(
      { id: 'claude:five-hour', provider: 'claude', label: 'Claude 5-hour', ...claude?.fiveHour },
      { id: 'claude:seven-day', provider: 'claude', label: 'Claude 7-day', ...claude?.sevenDay },
    );
  }
  for (const provider of ['codex', 'grok']) {
    if (engine && engine !== provider) continue;
    for (const window of status[provider]?.windows || []) {
      windows.push({ provider, planType: status[provider].planType || null, ...window });
    }
  }
  return windows;
}

function chipWindows(status, engine) {
  if (engine !== 'codex') return usageLimitWindows(status, engine);
  const codex = usageLimitWindows(status, 'codex');
  const general = codex.filter((window) => window.limitId === 'codex');
  return general.length ? general : codex;
}

export function usageChipText(projectId, engine = '') {
  const live = usageStore.liveByProject[projectId];
  const selectedEngine = engine || live?.engine || 'claude';
  const parts = [];
  if (live) parts.push(`${formatTokens(totalTokens(live))} tok`);
  for (const window of chipWindows(usageStore.limits, selectedEngine).slice(0, 2)) {
    if (window.utilization == null) continue;
    const label = selectedEngine !== 'claude'
      ? shortWindow(window.windowDurationMins)
      : window.id.endsWith('five-hour') ? '5h' : '7d';
    parts.push(`${label} ${Math.round(window.utilization)}%`);
  }
  return parts.join(' · ');
}

export function usageChipHot(projectId, engine = '') {
  const live = usageStore.liveByProject[projectId];
  const selectedEngine = engine || live?.engine || 'claude';
  return chipWindows(usageStore.limits, selectedEngine)
    .some((window) => Number(window.utilization || 0) >= 80);
}

export async function loadUsage({ append = false } = {}) {
  usageStore.loading = true;
  usageStore.error = '';
  try {
    const previous = usageStore.dashboard;
    const dashboard = await deck.usageDashboard({
      range: usageStore.range,
      projectId: usageStore.projectId,
      engine: usageStore.engine,
      limit: 80,
      offset: append ? previous.history.length : 0,
    }) || emptyUsageDashboard();
    usageStore.dashboard = append
      ? { ...dashboard, history: [...previous.history, ...dashboard.history] }
      : dashboard;
  } catch (err) {
    usageStore.error = err?.message || String(err);
  } finally {
    usageStore.loading = false;
  }
}

export function loadMoreUsage() {
  if (usageStore.loading || !usageStore.dashboard.historyHasMore) return;
  void loadUsage({ append: true });
}

export async function loadUsageLimits(force = false) {
  try {
    const status = await deck.usageLimits(!!force);
    usageStore.limits = status;
    usageStore.limitNotice = usageLimitNotice(status);
  } catch (err) {
    usageStore.limitNotice = `Limit refresh unavailable: ${err?.message || String(err)}. Token history is still current.`;
  }
}

export function initUsageMonitoring() {
  if (initialized) return;
  initialized = true;
  deck.onUsageUpdated?.((projectId, payload) => {
    usageStore.liveByProject = { ...usageStore.liveByProject, [projectId]: payload };
    if (usageStore.open && payload?.completed) void loadUsage();
  });
  deck.onUsageLimitsUpdated?.((payload) => {
    usageStore.limits = payload;
    usageStore.limitNotice = usageLimitNotice(payload);
  });
  void loadUsageLimits(false);
  setInterval(() => { void loadUsageLimits(false); }, 60 * 1000);
}

export function openUsage() {
  usageStore.open = true;
  usageStore.selectedTurnId = '';
  usageStore.details = null;
  void Promise.all([loadUsage(), loadUsageLimits(false)]);
}

export function closeUsage() {
  usageStore.open = false;
  usageStore.selectedTurnId = '';
  usageStore.details = null;
}

export async function setUsageFilter(key, value) {
  usageStore[key] = value;
  usageStore.selectedTurnId = '';
  usageStore.details = null;
  await loadUsage();
}

export async function selectUsageTurn(turnId) {
  if (usageStore.selectedTurnId === turnId) {
    usageStore.selectedTurnId = '';
    usageStore.details = null;
    return;
  }
  usageStore.selectedTurnId = turnId;
  usageStore.details = await deck.usageTurn(turnId);
}
