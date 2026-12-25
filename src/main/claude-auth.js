import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const USAGE_TTL_MS = 60 * 1000;
// A manual refresh skips the normal cache, but it must not send requests more often than this.
const USAGE_FORCED_TTL_MS = 30 * 1000;
const DEFAULT_RATE_LIMIT_BACKOFF_MS = 5 * 60 * 1000;
let usageCache = null;
let usageCacheAt = 0;
let usageRetryAt = 0;

export function claudeTokenFromJson(json) {
  try { return JSON.parse(json)?.claudeAiOauth?.accessToken || null; }
  catch { return null; }
}

// Claude Code stores OAuth credentials in a file on most platforms and in the login
// keychain on macOS. Keep this in one place so model discovery and usage diagnostics
// cannot drift apart again.
export async function claudeOAuthToken({
  readCredentials = () => readFileSync(join(homedir(), '.claude', '.credentials.json'), 'utf8'),
  readKeychain = () => execFileAsync(
    'security',
    ['find-generic-password', '-s', 'Claude Code-credentials', '-w'],
    { timeout: 5000 },
  ),
  platform = process.platform,
} = {}) {
  try {
    const fromFile = claudeTokenFromJson(readCredentials());
    if (fromFile) return fromFile;
  } catch { /* no credential file */ }
  if (platform !== 'darwin') return null;
  try {
    const result = await readKeychain();
    return claudeTokenFromJson(String(result?.stdout ?? result).trim());
  } catch {
    return null;
  }
}

function limitWindow(value) {
  if (!value) return null;
  const utilization = Number(value.utilization);
  return {
    utilization: Number.isFinite(utilization) ? utilization : null,
    resetsAt: value.resets_at || value.resetsAt || null,
  };
}

function responseHeader(response, name) {
  try { return response?.headers?.get?.(name) || response?.headers?.get?.(name.toLowerCase()) || ''; }
  catch { return ''; }
}

function retryAtFrom(response, now) {
  const raw = String(responseHeader(response, 'retry-after') || '').trim();
  if (/^\d+(?:\.\d+)?$/.test(raw)) return now + Math.max(1_000, Number(raw) * 1000);
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) && parsed > now ? parsed : now + DEFAULT_RATE_LIMIT_BACKOFF_MS;
}

function staleUsage(cache, { status = 0, retryAt = 0, message = '' } = {}) {
  return {
    ...cache,
    stale: true,
    error: {
      status: Number(status || 0),
      message: message || 'Claude limit refresh is temporarily unavailable',
      retryAt: Number(retryAt || 0) || null,
    },
  };
}

export function resetClaudeUsageCacheForTests() {
  usageCache = null;
  usageCacheAt = 0;
  usageRetryAt = 0;
}

export async function claudeUsageStatus({
  fetchImpl = fetch,
  force = false,
  token: providedToken = null,
  now = () => Date.now(),
} = {}) {
  const currentTime = Number(now());
  if (usageCache && currentTime - usageCacheAt < (force ? USAGE_FORCED_TTL_MS : USAGE_TTL_MS)) return usageCache;
  if (usageRetryAt > currentTime) {
    if (usageCache) {
      return staleUsage(usageCache, {
        status: 429,
        retryAt: usageRetryAt,
        message: 'Anthropic is rate-limiting limit refreshes; showing the last successful sample',
      });
    }
    const error = new Error('Claude usage refresh is rate-limited');
    error.status = 429;
    error.retryAt = usageRetryAt;
    throw error;
  }
  const token = providedToken || await claudeOAuthToken();
  if (!token) throw new Error('Claude Code OAuth credentials were not found');
  try {
    const response = await fetchImpl('https://api.anthropic.com/api/oauth/usage', {
      headers: {
        authorization: `Bearer ${token}`,
        'anthropic-version': '2023-06-01',
        'anthropic-beta': 'oauth-2025-04-20',
      },
    });
    if (!response.ok) {
      const status = Number(response.status || 0);
      if (status === 429) usageRetryAt = retryAtFrom(response, currentTime);
      const message = status === 429
        ? 'Anthropic is rate-limiting limit refreshes; showing the last successful sample'
        : `Claude usage request failed (${status || 'network'})`;
      if (usageCache) return staleUsage(usageCache, { status, retryAt: usageRetryAt, message });
      const error = new Error(message);
      error.status = status;
      error.retryAt = usageRetryAt || null;
      throw error;
    }
    const body = await response.json();
    usageCache = {
      fetchedAt: currentTime,
      stale: false,
      error: null,
      fiveHour: limitWindow(body.five_hour),
      sevenDay: limitWindow(body.seven_day),
      sevenDayOpus: limitWindow(body.seven_day_opus),
      sevenDaySonnet: limitWindow(body.seven_day_sonnet),
    };
    usageCacheAt = currentTime;
    usageRetryAt = 0;
    return usageCache;
  } catch (error) {
    if (usageCache) {
      return staleUsage(usageCache, {
        status: error?.status || 0,
        retryAt: error?.retryAt || usageRetryAt,
        message: error?.message || String(error),
      });
    }
    throw error;
  }
}
