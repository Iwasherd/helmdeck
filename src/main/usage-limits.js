import { normalizeCodexRateLimits } from '../shared/codex-rate-limits.js';

function errorDetails(error, provider) {
  return {
    status: Number(error?.status || 0),
    message: error?.message || `${provider} limit refresh is unavailable`,
    retryAt: Number(error?.retryAt || 0) || null,
  };
}

function staleProvider(previous, error, provider, empty) {
  return {
    ...(previous || empty),
    stale: true,
    error: errorDetails(error, provider),
  };
}

const GROK_PERIODS = {
  USAGE_PERIOD_TYPE_WEEKLY: { label: 'Grok 7-day', windowDurationMins: 7 * 1440 },
  USAGE_PERIOD_TYPE_MONTHLY: { label: 'Grok 30-day', windowDurationMins: 30 * 1440 },
};

export function normalizeGrokLimits({ plan, config = {} }, { fetchedAt }) {
  const period = config.currentPeriod;
  return {
    fetchedAt,
    stale: false,
    error: null,
    planType: plan || null,
    windows: !period ? [] : [{
      id: 'grok:period',
      ...(GROK_PERIODS[period.type] || { label: 'Grok limit' }),
      // A fresh period can come without the percent.
      utilization: config.creditUsagePercent ?? (config.isUnifiedBillingUser ? 0 : null),
      resetsAt: period.end || null,
    }],
  };
}

export async function loadUsageLimits({
  force = false,
  claudeUsage,
  codexRateLimits,
  grokLimits = async () => null, // null: Grok is not installed or not signed in
  store,
  now = () => Date.now(),
}) {
  const [claudeResult, codexResult, grokResult] = await Promise.allSettled([
    claudeUsage({ force: !!force }),
    codexRateLimits({ force: !!force }),
    grokLimits({ force: !!force }),
  ]);

  let claude;
  if (claudeResult.status === 'fulfilled') {
    claude = claudeResult.value;
    store.saveLimitSample(claude);
  } else {
    claude = staleProvider(store.latestLimitSample(), claudeResult.reason, 'Claude', {
      fetchedAt: 0,
      fiveHour: null,
      sevenDay: null,
      sevenDayOpus: null,
      sevenDaySonnet: null,
    });
  }

  let codex;
  if (codexResult.status === 'fulfilled') {
    codex = normalizeCodexRateLimits(codexResult.value, { fetchedAt: Number(now()) });
    store.saveProviderLimitSample('codex', codex);
  } else {
    codex = staleProvider(store.latestProviderLimitSample('codex'), codexResult.reason, 'Codex', {
      fetchedAt: 0,
      planType: null,
      windows: [],
      resetCredits: 0,
    });
  }

  let grok = null;
  if (grokResult.status === 'rejected') {
    grok = staleProvider(store.latestProviderLimitSample('grok'), grokResult.reason, 'Grok', { fetchedAt: 0, planType: null, windows: [] });
  } else if (grokResult.value) {
    grok = normalizeGrokLimits(grokResult.value, { fetchedAt: Number(now()) });
    store.saveProviderLimitSample('grok', grok);
  }

  // Preserve the historical top-level Claude fields for already installed mobile
  // clients, while exposing explicit provider blocks to new desktop/mobile builds.
  return {
    ...claude,
    // Keep top-level timestamps Claude-compatible for already installed mobile
    // clients. New clients read each provider's own fetchedAt value.
    claude,
    codex,
    ...(grok ? { grok } : {}),
  };
}
