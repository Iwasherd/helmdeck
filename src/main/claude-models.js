// Dynamic Claude model list. Fetches /v1/models from the Anthropic API using the Claude Code
// OAuth token (the same subscription login the CLI uses), so newly released models appear
// automatically instead of being hardcoded. Cached in-memory; falls back to the cache (or [])
// when offline / no token.
import { claudeOAuthToken } from './claude-auth.js';

const TTL = 5 * 60 * 1000;
let cache = null;
let cacheAt = 0;

export async function claudeModels() {
  if (cache && Date.now() - cacheAt < TTL) return cache;
  const token = await claudeOAuthToken();
  if (!token) return cache || [];
  try {
    const res = await fetch('https://api.anthropic.com/v1/models?limit=100', {
      headers: { authorization: `Bearer ${token}`, 'anthropic-version': '2023-06-01' },
    });
    if (!res.ok) { console.error('[models] /v1/models', res.status); return cache || []; }
    const j = await res.json();
    cache = (j.data || []).map((m) => ({ id: m.id, name: m.display_name || m.id }));
    cacheAt = Date.now();
    console.log('[models] loaded', cache.length, 'Claude models');
    return cache;
  } catch (err) { console.error('[models] fetch failed', err.message); return cache || []; }
}
