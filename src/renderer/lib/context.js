// Context window size by model and explicit SDK/app-server metadata.

export const MODEL_CONTEXT = [
  // [model name regexp, window size in tokens]
  [/claude.*sonnet.*4/, 200_000], // Sonnet 4 / 4.5 (1M — beta only, see below)
  [/claude.*opus.*4/, 200_000], // Opus 4 / 4.1 / 4.5
  [/claude.*haiku.*4/, 200_000], // Haiku 4.5
  [/claude-3-7-sonnet/, 200_000],
  [/claude-3-5-sonnet/, 200_000],
  [/claude-3-5-haiku/, 200_000],
  [/claude-3-opus/, 200_000],
  [/claude-3-haiku/, 200_000],
  [/gpt-4o|gpt-4\.1|o1|o3/, 128_000],
  [/gemini.*1\.5/, 1_000_000],
];

export function contextWindowFor(model = '', event = null) {
  // 1) explicit value from the SDK, if present (try different field names)
  for (const key of ['model_context_window', 'context_window', 'contextWindow',
    'modelContextWindow', 'max_context_tokens', 'window_size']) {
    const v = event && Number(event[key]);
    if (v && v > 1000) return v;
  }
  const m = String(model).toLowerCase();
  // Codex app-server reports the real window through token_count metadata. Treat it as
  // unknown until that arrives instead of guessing from a hardcoded model table.
  if (/codex/.test(m)) return 0;
  // 3) 1M beta context (Sonnet with 1M enabled)
  if (/\[1m\]|-1m\b|context-1m|1m-context/.test(m)) return 1_000_000;
  // 2) per-model table
  for (const [re, win] of MODEL_CONTEXT) if (re.test(m)) return win;
  return 200_000; // reasonable default for an unknown Claude model
}

// Effective context window: use only an explicit/model-derived value. Do not auto-grow
// the window from usage, because that hides bad model metadata and makes the widget look
// like it has a huge context window when Helmdeck only measured a large request.
export const CTX_TIERS = [200_000, 1_000_000, 2_000_000];

export function effectiveCtxWindow(s) {
  const win = Number(s?.ctxWindow || 0);
  return win > 1000 ? win : 0;
}
