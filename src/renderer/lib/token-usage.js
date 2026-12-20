function num(v) {
  const n = Number(v || 0);
  return Number.isFinite(n) ? n : 0;
}

export function usageContextTokens(usage = null) {
  if (!usage) return 0;

  // OpenAI/Codex report the request total directly. Prefer it over rebuilding a
  // number from nested cache fields, because cached input is already included in
  // input_tokens for that provider shape.
  const total = num(usage.total_tokens || usage.totalTokens);
  if (total > 0) return total;

  // Anthropic reports these as separate usage buckets. They are all provider
  // counters, not tokenizer estimates, so summing them is the least lossy shape.
  return num(usage.input_tokens)
    + num(usage.cache_read_input_tokens)
    + num(usage.cache_creation_input_tokens)
    + num(usage.output_tokens);
}
