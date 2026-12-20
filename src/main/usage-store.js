function number(value) {
  const parsed = Number(value || 0);
  return Number.isFinite(parsed) ? Math.max(0, Math.trunc(parsed)) : 0;
}

function toolSummary(tools = []) {
  const counts = new Map();
  for (const tool of tools) {
    const name = String(tool.tool_name || 'Tool');
    counts.set(name, (counts.get(name) || 0) + 1);
  }
  return [...counts.entries()].map(([name, count]) => count > 1 ? `${name} ×${count}` : name).join(', ');
}

function stepTotal(step = {}) {
  return number(step.input_tokens) + number(step.output_tokens)
    + number(step.cache_read_tokens) + number(step.cache_creation_tokens);
}

function impactWeight(step, engine) {
  if (engine !== 'claude') return Math.max(1, stepTotal(step));
  // This is only an attribution weight. The authoritative turn cost is the SDK's
  // cumulative session cost delta. Cache reads are cheaper than fresh/cache-write
  // input and output is more expensive, so raw token totals would mislead badly.
  return Math.max(1,
    number(step.input_tokens)
      + number(step.cache_read_tokens) * 0.1
      + number(step.cache_creation_tokens) * 1.25
      + number(step.output_tokens) * 5,
  );
}

function enrichSteps(turn, steps, tools) {
  const ordered = [...steps].sort((a, b) => number(a.created_at) - number(b.created_at) || number(a.id) - number(b.id));
  const outcomeTools = ordered.map(() => []);
  const assigned = new Set();

  // New rows have an exact provider request id. Older rows are reconstructed by
  // attaching a tool to the closest assistant response (SDK timestamps differ by
  // a few milliseconds when the response immediately launches the tool).
  for (let index = 0; index < ordered.length; index += 1) {
    const requestId = String(ordered[index].request_id || '');
    if (!requestId) continue;
    for (const tool of tools) {
      if (String(tool.request_id || '') !== requestId) continue;
      outcomeTools[index].push(tool);
      assigned.add(tool.id);
    }
  }
  for (const tool of tools) {
    if (assigned.has(tool.id) || !ordered.length) continue;
    const startedAt = number(tool.started_at);
    let best = 0;
    let distance = Number.POSITIVE_INFINITY;
    for (let index = 0; index < ordered.length; index += 1) {
      const candidate = Math.abs(number(ordered[index].created_at) - startedAt);
      if (candidate < distance) { best = index; distance = candidate; }
    }
    if (distance > 750) {
      best = ordered.findLastIndex((step) => number(step.created_at) <= startedAt);
      if (best < 0) best = 0;
    }
    outcomeTools[best].push(tool);
  }

  let previousContext = 0;
  let previousAt = number(turn?.started_at);
  const enriched = ordered.map((step, index) => {
    const createdAt = number(step.created_at);
    const called = outcomeTools[index];
    let cause = [];
    for (let prior = index - 1; prior >= 0 && !cause.length; prior -= 1) cause = outcomeTools[prior];
    const contextTokens = number(step.input_tokens)
      + number(step.cache_read_tokens) + number(step.cache_creation_tokens);
    const contextDelta = contextTokens - previousContext;
    const causeLabel = index === 0
      ? (turn?.prompt_preview ? 'User prompt' : 'Turn start')
      : cause.length ? `${toolSummary(cause)} result` : 'Model continuation';
    const outcomeLabel = called.length
      ? toolSummary(called)
      : index === ordered.length - 1 ? 'Final answer' : 'Model reply';
    const row = {
      ...step,
      sequence: index + 1,
      operation: `${causeLabel} → ${outcomeLabel}`,
      operation_kind: index === 0 ? 'initial' : called.length ? 'tool_loop' : index === ordered.length - 1 ? 'final' : 'continuation',
      cause: causeLabel,
      outcome: outcomeLabel,
      context_tokens: contextTokens,
      context_delta: contextDelta,
      elapsed_ms: Math.max(0, createdAt - number(turn?.started_at)),
      since_previous_ms: index === 0 ? Math.max(0, createdAt - number(turn?.started_at)) : Math.max(0, createdAt - previousAt),
      tool_result_chars: cause.reduce((sum, tool) => sum + number(tool.result_chars), 0),
      tool_errors: cause.reduce((sum, tool) => sum + (number(tool.is_error) ? 1 : 0), 0),
      related_tools: cause.map((tool) => ({
        name: tool.tool_name || 'Tool', input_preview: tool.input_preview || '',
        result_chars: number(tool.result_chars), is_error: number(tool.is_error) > 0,
      })),
      called_tools: called.map((tool) => ({
        name: tool.tool_name || 'Tool', input_chars: number(tool.input_chars),
        input_preview: tool.input_preview || '',
      })),
    };
    previousAt = createdAt;
    previousContext = contextTokens;
    return row;
  });

  const weights = enriched.map((step) => impactWeight(step, turn?.engine));
  const totalWeight = weights.reduce((sum, value) => sum + value, 0) || 1;
  for (let index = 0; index < enriched.length; index += 1) {
    enriched[index].impact_share = weights[index] / totalWeight * 100;
    enriched[index].allocated_cost_usd = turn?.cost_usd == null
      ? null : Number(turn.cost_usd) * weights[index] / totalWeight;
  }
  return enriched;
}

function turnCostBreakdown(turn, steps) {
  const buckets = [
    { key: 'cache_read', label: 'Reused context', tokens: 0, multiplier: 0.1 },
    { key: 'cache_creation', label: 'New cache entries', tokens: 0, multiplier: 1.25 },
    { key: 'fresh_input', label: 'Fresh input', tokens: 0, multiplier: 1 },
    { key: 'output', label: 'Model output', tokens: 0, multiplier: 5 },
  ];
  for (const step of steps) {
    buckets[0].tokens += number(step.cache_read_tokens);
    buckets[1].tokens += number(step.cache_creation_tokens);
    buckets[2].tokens += number(step.input_tokens);
    buckets[3].tokens += number(step.output_tokens);
  }
  const weightedTotal = buckets.reduce((sum, bucket) => sum + bucket.tokens * bucket.multiplier, 0) || 1;
  const actualCost = turn?.cost_usd == null ? null : Number(turn.cost_usd);
  return buckets.map((bucket) => {
    const weight = bucket.tokens * bucket.multiplier;
    return {
      key: bucket.key,
      label: bucket.label,
      tokens: bucket.tokens,
      share: weight / weightedTotal * 100,
      allocated_cost_usd: actualCost == null ? null : actualCost * weight / weightedTotal,
    };
  });
}

function diagnoseTurn(turn, steps, tools) {
  const calls = steps.length;
  const contextTokens = steps.reduce((sum, step) => sum + number(step.context_tokens), 0);
  const cacheReadTokens = steps.reduce((sum, step) => sum + number(step.cache_read_tokens), 0);
  const cacheCreationTokens = steps.reduce((sum, step) => sum + number(step.cache_creation_tokens), 0);
  const freshInputTokens = steps.reduce((sum, step) => sum + number(step.input_tokens), 0);
  const outputTokens = steps.reduce((sum, step) => sum + number(step.output_tokens), 0);
  const toolResultChars = tools.reduce((sum, tool) => sum + number(tool.result_chars), 0);
  const subagentSteps = steps.filter((step) => number(step.is_subagent) > 0);
  const subagentTokens = subagentSteps.reduce((sum, step) => sum + stepTotal(step), 0);
  const averageContextTokens = calls ? Math.round(contextTokens / calls) : 0;
  const reusedPercent = contextTokens ? Math.round(cacheReadTokens / contextTokens * 100) : 0;
  const guardianThreshold = 400_000; // matches CLAUDE_AUTO_COMPACT_TOKENS in sessions.js
  const callsOverGuardian = steps.filter((step) => number(step.context_tokens) >= guardianThreshold).length;
  const avoidableCacheReadTokens = steps.reduce((sum, step) => (
    sum + Math.max(0, number(step.cache_read_tokens) - guardianThreshold)
  ), 0);
  let mainDriver = 'model_calls';
  if (subagentTokens >= contextTokens * 0.25 && subagentSteps.length) mainDriver = 'subagent_work';
  else if (averageContextTokens >= 200_000 && calls > 1) mainDriver = 'long_context_loop';
  else if (cacheCreationTokens > cacheReadTokens) mainDriver = 'cache_build';
  else if (toolResultChars >= 100_000) mainDriver = 'large_tool_results';
  else if (outputTokens > contextTokens) mainDriver = 'large_output';
  return {
    main_driver: mainDriver,
    calls,
    context_tokens: contextTokens,
    average_context_tokens: averageContextTokens,
    cache_read_tokens: cacheReadTokens,
    cache_creation_tokens: cacheCreationTokens,
    fresh_input_tokens: freshInputTokens,
    output_tokens: outputTokens,
    reused_percent: reusedPercent,
    tool_result_chars: toolResultChars,
    estimated_tool_result_tokens: Math.ceil(toolResultChars / 4),
    subagent_calls: subagentSteps.length,
    subagent_tokens: subagentTokens,
    guardian_threshold_tokens: guardianThreshold,
    calls_over_guardian: callsOverGuardian,
    avoidable_cache_read_tokens: avoidableCacheReadTokens,
    cost_breakdown: turnCostBreakdown(turn, steps),
    cost_usd: turn?.cost_usd ?? null,
    cumulative_cost_usd: turn?.cumulative_cost_usd ?? null,
  };
}

function filterSql(filters = {}, alias = 't') {
  const where = [`${alias}.started_at >= ?`];
  const params = [number(filters.since)];
  if (filters.projectId) { where.push(`${alias}.project_id = ?`); params.push(String(filters.projectId)); }
  if (filters.engine) { where.push(`${alias}.engine = ?`); params.push(String(filters.engine)); }
  return { clause: where.join(' AND '), params };
}

export class UsageStore {
  constructor(database) {
    this.db = database;
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS usage_turns (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        session_id TEXT,
        engine TEXT NOT NULL,
        model TEXT,
        started_at INTEGER NOT NULL,
        ended_at INTEGER,
        status TEXT NOT NULL DEFAULT 'running',
        input_tokens INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0,
        cache_read_tokens INTEGER NOT NULL DEFAULT 0,
        cache_creation_tokens INTEGER NOT NULL DEFAULT 0,
        api_calls INTEGER NOT NULL DEFAULT 0,
        tool_calls INTEGER NOT NULL DEFAULT 0,
        subagent_tokens INTEGER NOT NULL DEFAULT 0,
        cost_usd REAL,
        cumulative_cost_usd REAL,
        duration_ms INTEGER,
        num_turns INTEGER,
        prompt_preview TEXT,
        prompt_chars INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_usage_turns_started ON usage_turns(started_at DESC);
      CREATE INDEX IF NOT EXISTS idx_usage_turns_project_started ON usage_turns(project_id, started_at DESC);
      CREATE TABLE IF NOT EXISTS usage_steps (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        turn_id TEXT NOT NULL,
        request_id TEXT,
        created_at INTEGER NOT NULL,
        model TEXT,
        input_tokens INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0,
        cache_read_tokens INTEGER NOT NULL DEFAULT 0,
        cache_creation_tokens INTEGER NOT NULL DEFAULT 0,
        cache_metrics_available INTEGER NOT NULL DEFAULT 0,
        context_window INTEGER NOT NULL DEFAULT 0,
        is_subagent INTEGER NOT NULL DEFAULT 0,
        FOREIGN KEY(turn_id) REFERENCES usage_turns(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_usage_steps_turn ON usage_steps(turn_id, created_at);
      CREATE TABLE IF NOT EXISTS usage_tool_calls (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        turn_id TEXT NOT NULL,
        tool_use_id TEXT,
        request_id TEXT,
        tool_name TEXT NOT NULL,
        started_at INTEGER NOT NULL,
        ended_at INTEGER,
        input_chars INTEGER NOT NULL DEFAULT 0,
        input_preview TEXT,
        result_chars INTEGER NOT NULL DEFAULT 0,
        is_error INTEGER NOT NULL DEFAULT 0,
        attributed_output_tokens INTEGER NOT NULL DEFAULT 0,
        UNIQUE(turn_id, tool_use_id),
        FOREIGN KEY(turn_id) REFERENCES usage_turns(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_usage_tools_turn ON usage_tool_calls(turn_id);
      CREATE INDEX IF NOT EXISTS idx_usage_tools_name ON usage_tool_calls(tool_name, started_at DESC);
      CREATE TABLE IF NOT EXISTS usage_model_usage (
        turn_id TEXT NOT NULL,
        model TEXT NOT NULL,
        input_tokens INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0,
        cache_read_tokens INTEGER NOT NULL DEFAULT 0,
        cache_creation_tokens INTEGER NOT NULL DEFAULT 0,
        cost_usd REAL,
        cumulative_cost_usd REAL,
        PRIMARY KEY(turn_id, model),
        FOREIGN KEY(turn_id) REFERENCES usage_turns(id) ON DELETE CASCADE
      );
      CREATE TABLE IF NOT EXISTS usage_limit_samples (
        sampled_at INTEGER PRIMARY KEY,
        five_hour REAL,
        seven_day REAL,
        seven_day_opus REAL,
        seven_day_sonnet REAL,
        five_hour_resets_at TEXT,
        seven_day_resets_at TEXT
      );
      CREATE TABLE IF NOT EXISTS usage_provider_limit_samples (
        provider TEXT PRIMARY KEY,
        sampled_at INTEGER NOT NULL,
        payload TEXT NOT NULL
      );
    `);

    // Existing databases predate provider-aware cache accounting. Claude rows already
    // contain separate cache buckets, while historical Codex rows cannot be reconstructed
    // safely because cached input was folded into input_tokens. Mark only the former as
    // measured so old Codex data is shown as unavailable instead of a false 0% reuse rate.
    const stepColumns = this.db.prepare('PRAGMA table_info(usage_steps)').all();
    if (!stepColumns.some((column) => column.name === 'cache_metrics_available')) {
      this.db.exec('ALTER TABLE usage_steps ADD COLUMN cache_metrics_available INTEGER NOT NULL DEFAULT 0');
      this.db.exec(`
        UPDATE usage_steps SET cache_metrics_available = 1
        WHERE turn_id IN (SELECT id FROM usage_turns WHERE engine = 'claude')
      `);
    }
    if (!stepColumns.some((column) => column.name === 'context_window')) {
      this.db.exec('ALTER TABLE usage_steps ADD COLUMN context_window INTEGER NOT NULL DEFAULT 0');
    }
    // The Agent SDK may emit the same assistant response several times while its
    // content blocks settle. One provider request id is one billable model call.
    this.db.exec(`
      DELETE FROM usage_steps
      WHERE request_id IS NOT NULL AND request_id <> ''
        AND id NOT IN (
          SELECT MAX(id) FROM usage_steps
          WHERE request_id IS NOT NULL AND request_id <> ''
          GROUP BY turn_id, request_id
        );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_usage_steps_request
      ON usage_steps(turn_id, request_id) WHERE request_id IS NOT NULL AND request_id <> '';
      UPDATE usage_steps SET cache_metrics_available = 1
      WHERE turn_id IN (SELECT id FROM usage_turns WHERE engine = 'claude');
    `);
    const turnColumns = this.db.prepare('PRAGMA table_info(usage_turns)').all();
    if (!turnColumns.some((column) => column.name === 'prompt_preview')) {
      this.db.exec('ALTER TABLE usage_turns ADD COLUMN prompt_preview TEXT');
    }
    if (!turnColumns.some((column) => column.name === 'prompt_chars')) {
      this.db.exec('ALTER TABLE usage_turns ADD COLUMN prompt_chars INTEGER NOT NULL DEFAULT 0');
    }
    if (!turnColumns.some((column) => column.name === 'cumulative_cost_usd')) {
      this.db.exec('ALTER TABLE usage_turns ADD COLUMN cumulative_cost_usd REAL');
      this.migrateCumulativeTurnCosts();
    }
    const toolColumns = this.db.prepare('PRAGMA table_info(usage_tool_calls)').all();
    if (!toolColumns.some((column) => column.name === 'request_id')) {
      this.db.exec('ALTER TABLE usage_tool_calls ADD COLUMN request_id TEXT');
    }
    if (!toolColumns.some((column) => column.name === 'input_preview')) {
      this.db.exec('ALTER TABLE usage_tool_calls ADD COLUMN input_preview TEXT');
    }
    const modelColumns = this.db.prepare('PRAGMA table_info(usage_model_usage)').all();
    if (!modelColumns.some((column) => column.name === 'cumulative_cost_usd')) {
      this.db.exec('ALTER TABLE usage_model_usage ADD COLUMN cumulative_cost_usd REAL');
      this.migrateCumulativeModelCosts();
    }
    this.recalculateTurnTotals();
  }

  migrateCumulativeTurnCosts() {
    const rows = this.db.prepare(`
      SELECT id, session_id, cost_usd FROM usage_turns
      WHERE cost_usd IS NOT NULL ORDER BY session_id, ended_at, started_at, id
    `).all();
    const previous = new Map();
    const update = this.db.prepare('UPDATE usage_turns SET cost_usd = ?, cumulative_cost_usd = ? WHERE id = ?');
    for (const row of rows) {
      const cumulative = Number(row.cost_usd);
      const key = row.session_id ? String(row.session_id) : `turn:${row.id}`;
      const before = previous.get(key);
      update.run(before == null ? null : Math.max(0, cumulative - before), cumulative, row.id);
      previous.set(key, cumulative);
    }
  }

  migrateCumulativeModelCosts() {
    const rows = this.db.prepare(`
      SELECT m.turn_id, m.model, m.cost_usd, t.session_id, t.ended_at, t.started_at
      FROM usage_model_usage m JOIN usage_turns t ON t.id = m.turn_id
      WHERE m.cost_usd IS NOT NULL
      ORDER BY t.session_id, m.model, t.ended_at, t.started_at, m.turn_id
    `).all();
    const previous = new Map();
    const update = this.db.prepare(`
      UPDATE usage_model_usage SET cost_usd = ?, cumulative_cost_usd = ?
      WHERE turn_id = ? AND model = ?
    `);
    for (const row of rows) {
      const cumulative = Number(row.cost_usd);
      const key = `${row.session_id || `turn:${row.turn_id}`}\n${row.model}`;
      const before = previous.get(key);
      update.run(before == null ? null : Math.max(0, cumulative - before), cumulative, row.turn_id, row.model);
      previous.set(key, cumulative);
    }
  }

  recalculateTurnTotals(turnId = '') {
    const where = turnId ? 'WHERE id = ?' : '';
    this.db.prepare(`
      UPDATE usage_turns SET
        input_tokens = COALESCE((SELECT SUM(input_tokens) FROM usage_steps WHERE turn_id = usage_turns.id), 0),
        output_tokens = COALESCE((SELECT SUM(output_tokens) FROM usage_steps WHERE turn_id = usage_turns.id), 0),
        cache_read_tokens = COALESCE((SELECT SUM(cache_read_tokens) FROM usage_steps WHERE turn_id = usage_turns.id), 0),
        cache_creation_tokens = COALESCE((SELECT SUM(cache_creation_tokens) FROM usage_steps WHERE turn_id = usage_turns.id), 0),
        api_calls = (SELECT COUNT(*) FROM usage_steps WHERE turn_id = usage_turns.id),
        tool_calls = (SELECT COUNT(*) FROM usage_tool_calls WHERE turn_id = usage_turns.id),
        subagent_tokens = COALESCE((SELECT SUM(
          CASE WHEN is_subagent = 1 THEN input_tokens + output_tokens + cache_read_tokens + cache_creation_tokens ELSE 0 END
        ) FROM usage_steps WHERE turn_id = usage_turns.id), 0)
      ${where}
    `).run(...(turnId ? [turnId] : []));
  }

  beginTurn(turn) {
    this.db.prepare(`
      INSERT OR IGNORE INTO usage_turns(
        id, project_id, session_id, engine, model, started_at, prompt_preview, prompt_chars
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      turn.id, turn.projectId, turn.sessionId || null, turn.engine, turn.model || '',
      number(turn.startedAt), turn.promptPreview || null, number(turn.promptChars),
    );
  }

  updateTurnPrompt(turnId, promptPreview, promptChars) {
    this.db.prepare(`
      UPDATE usage_turns SET prompt_preview = ?, prompt_chars = ? WHERE id = ?
    `).run(promptPreview || null, number(promptChars), turnId);
  }

  addStep(turnId, step) {
    const input = number(step.inputTokens);
    const output = number(step.outputTokens);
    const cacheRead = number(step.cacheReadTokens);
    const cacheCreation = number(step.cacheCreationTokens);
    this.db.prepare(`
      INSERT INTO usage_steps(
        turn_id, request_id, created_at, model, input_tokens, output_tokens,
        cache_read_tokens, cache_creation_tokens, cache_metrics_available, context_window, is_subagent
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(turn_id, request_id) WHERE request_id IS NOT NULL AND request_id <> ''
      DO UPDATE SET
        created_at = excluded.created_at, model = excluded.model,
        input_tokens = excluded.input_tokens, output_tokens = excluded.output_tokens,
        cache_read_tokens = excluded.cache_read_tokens,
        cache_creation_tokens = excluded.cache_creation_tokens,
        cache_metrics_available = excluded.cache_metrics_available,
        context_window = MAX(usage_steps.context_window, excluded.context_window),
        is_subagent = excluded.is_subagent
    `).run(
      turnId, step.requestId || null, number(step.createdAt), step.model || '', input, output,
      cacheRead, cacheCreation, step.cacheMetricsAvailable ? 1 : 0,
      number(step.contextWindow), step.isSubagent ? 1 : 0,
    );
    this.db.prepare(`UPDATE usage_turns SET model = CASE WHEN ? <> '' THEN ? ELSE model END WHERE id = ?`)
      .run(step.model || '', step.model || '', turnId);
    this.recalculateTurnTotals(turnId);
    return this.db.prepare(`
      SELECT input_tokens, output_tokens, cache_read_tokens, cache_creation_tokens,
        api_calls, tool_calls, subagent_tokens
      FROM usage_turns WHERE id = ?
    `).get(turnId);
  }

  addTool(turnId, tool) {
    this.db.prepare(`
      INSERT OR IGNORE INTO usage_tool_calls(
        turn_id, tool_use_id, request_id, tool_name, started_at, input_chars, input_preview
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      turnId, tool.id || null, tool.requestId || null, tool.name || 'tool',
      number(tool.startedAt), number(tool.inputChars), tool.inputPreview || null,
    );
    this.db.prepare(`UPDATE usage_turns SET tool_calls = (
      SELECT COUNT(*) FROM usage_tool_calls WHERE turn_id = ?
    ) WHERE id = ?`).run(turnId, turnId);
  }

  completeTool(turnId, tool) {
    if (!tool.id) return;
    this.db.prepare(`
      UPDATE usage_tool_calls SET ended_at = ?, result_chars = ?, is_error = ?
      WHERE turn_id = ? AND tool_use_id = ?
    `).run(number(tool.endedAt), number(tool.resultChars), tool.isError ? 1 : 0, turnId, tool.id);
  }

  finishTurn(turnId, result = {}) {
    const endedAt = number(result.endedAt || Date.now());
    const turn = this.db.prepare('SELECT session_id, started_at FROM usage_turns WHERE id = ?').get(turnId);
    const cumulativeCost = result.cumulativeCostUsd == null ? null : Number(result.cumulativeCostUsd);
    const previous = cumulativeCost == null ? null : this.db.prepare(`
      SELECT cumulative_cost_usd FROM usage_turns
      WHERE session_id = ? AND id <> ? AND started_at < ? AND cumulative_cost_usd IS NOT NULL
      ORDER BY ended_at DESC, started_at DESC LIMIT 1
    `).get(turn?.session_id || '', turnId, number(turn?.started_at));
    const turnCost = cumulativeCost == null || previous?.cumulative_cost_usd == null
      ? null : Math.max(0, cumulativeCost - Number(previous.cumulative_cost_usd));
    this.db.prepare(`
      UPDATE usage_turns SET ended_at = ?, status = ?, cost_usd = ?, cumulative_cost_usd = ?,
        duration_ms = ?, num_turns = ?
      WHERE id = ?
    `).run(
      endedAt, result.status || 'success', turnCost, cumulativeCost,
      result.durationMs == null ? null : number(result.durationMs),
      result.numTurns == null ? null : number(result.numTurns), turnId,
    );
    for (const [model, usage] of Object.entries(result.modelUsage || {})) {
      const modelCumulativeCost = usage.costUSD == null && usage.cost_usd == null
        ? null : Number(usage.costUSD ?? usage.cost_usd);
      const previousModel = modelCumulativeCost == null ? null : this.db.prepare(`
        SELECT m.cumulative_cost_usd
        FROM usage_model_usage m JOIN usage_turns t ON t.id = m.turn_id
        WHERE t.session_id = ? AND m.model = ? AND t.started_at < ?
          AND m.cumulative_cost_usd IS NOT NULL
        ORDER BY t.ended_at DESC, t.started_at DESC LIMIT 1
      `).get(turn?.session_id || '', model, number(turn?.started_at));
      const modelCost = modelCumulativeCost == null || previousModel?.cumulative_cost_usd == null
        ? null : Math.max(0, modelCumulativeCost - Number(previousModel.cumulative_cost_usd));
      this.db.prepare(`
        INSERT OR REPLACE INTO usage_model_usage(
          turn_id, model, input_tokens, output_tokens, cache_read_tokens,
          cache_creation_tokens, cost_usd, cumulative_cost_usd
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        turnId, model, number(usage.inputTokens ?? usage.input_tokens),
        number(usage.outputTokens ?? usage.output_tokens),
        number(usage.cacheReadInputTokens ?? usage.cache_read_input_tokens),
        number(usage.cacheCreationInputTokens ?? usage.cache_creation_input_tokens),
        modelCost, modelCumulativeCost,
      );
    }
    const row = this.db.prepare('SELECT output_tokens, tool_calls FROM usage_turns WHERE id = ?').get(turnId);
    if (number(row?.tool_calls)) {
      this.db.prepare(`
        UPDATE usage_tool_calls SET attributed_output_tokens = CAST(? / ? AS INTEGER)
        WHERE turn_id = ?
      `).run(number(row.output_tokens), number(row.tool_calls), turnId);
    }
    return this.db.prepare('SELECT * FROM usage_turns WHERE id = ?').get(turnId);
  }

  saveLimitSample(status) {
    if (!status || status.stale) return;
    this.db.prepare(`
      INSERT OR REPLACE INTO usage_limit_samples(
        sampled_at, five_hour, seven_day, seven_day_opus, seven_day_sonnet,
        five_hour_resets_at, seven_day_resets_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      number(status.fetchedAt || Date.now()), status.fiveHour?.utilization ?? null,
      status.sevenDay?.utilization ?? null, status.sevenDayOpus?.utilization ?? null,
      status.sevenDaySonnet?.utilization ?? null, status.fiveHour?.resetsAt || null,
      status.sevenDay?.resetsAt || null,
    );
  }

  latestLimitSample() {
    const row = this.db.prepare(`
      SELECT sampled_at, five_hour, seven_day, seven_day_opus, seven_day_sonnet,
        five_hour_resets_at, seven_day_resets_at
      FROM usage_limit_samples ORDER BY sampled_at DESC LIMIT 1
    `).get();
    if (!row) return null;
    const window = (utilization, resetsAt) => utilization == null ? null : ({
      utilization: Number(utilization),
      resetsAt: resetsAt || null,
    });
    return {
      fetchedAt: number(row.sampled_at),
      stale: true,
      fiveHour: window(row.five_hour, row.five_hour_resets_at),
      sevenDay: window(row.seven_day, row.seven_day_resets_at),
      sevenDayOpus: window(row.seven_day_opus, null),
      sevenDaySonnet: window(row.seven_day_sonnet, null),
    };
  }

  saveProviderLimitSample(provider, status) {
    if (!provider || !status || status.stale) return;
    this.db.prepare(`
      INSERT OR REPLACE INTO usage_provider_limit_samples(provider, sampled_at, payload)
      VALUES (?, ?, ?)
    `).run(String(provider), number(status.fetchedAt || Date.now()), JSON.stringify(status));
  }

  latestProviderLimitSample(provider) {
    const row = this.db.prepare(`
      SELECT sampled_at, payload FROM usage_provider_limit_samples WHERE provider = ?
    `).get(String(provider || ''));
    if (!row) return null;
    try {
      return {
        ...JSON.parse(row.payload),
        fetchedAt: number(row.sampled_at),
        stale: true,
      };
    } catch {
      return null;
    }
  }

  dashboard(filters = {}) {
    const { clause, params } = filterSql(filters);
    const summary = this.db.prepare(`
      SELECT COUNT(*) AS turns, COUNT(DISTINCT session_id) AS sessions,
        COALESCE(SUM(input_tokens), 0) AS input_tokens,
        COALESCE(SUM(output_tokens), 0) AS output_tokens,
        COALESCE(SUM(cache_read_tokens), 0) AS cache_read_tokens,
        COALESCE(SUM(cache_creation_tokens), 0) AS cache_creation_tokens,
        COALESCE(SUM(api_calls), 0) AS api_calls, COALESCE(SUM(tool_calls), 0) AS tool_calls,
        COALESCE(SUM(subagent_tokens), 0) AS subagent_tokens,
        COALESCE(SUM(cost_usd), 0) AS cost_usd,
        SUM(CASE WHEN cost_usd IS NULL AND cumulative_cost_usd IS NOT NULL THEN 1 ELSE 0 END) AS cost_baseline_turns
      FROM usage_turns t WHERE ${clause}
    `).get(...params);
    const cacheSummary = this.db.prepare(`
      SELECT
        COALESCE(SUM(CASE WHEN s.cache_metrics_available = 1 THEN 1 ELSE 0 END), 0) AS cache_metrics_calls,
        COALESCE(SUM(CASE WHEN s.cache_metrics_available = 0 THEN 1 ELSE 0 END), 0) AS cache_metrics_missing_calls,
        COALESCE(SUM(CASE WHEN s.is_subagent = 1 THEN 1 ELSE 0 END), 0) AS subagent_calls,
        COALESCE(SUM(CASE WHEN s.cache_metrics_available = 1 THEN s.input_tokens ELSE 0 END), 0) AS cache_measured_input_tokens,
        COALESCE(SUM(CASE WHEN s.cache_metrics_available = 1 THEN s.cache_read_tokens ELSE 0 END), 0) AS cache_measured_read_tokens,
        COALESCE(SUM(CASE WHEN s.cache_metrics_available = 1 THEN s.cache_creation_tokens ELSE 0 END), 0) AS cache_measured_creation_tokens
      FROM usage_steps s JOIN usage_turns t ON t.id = s.turn_id
      WHERE ${clause}
    `).get(...params);
    Object.assign(summary, cacheSummary);
    const projects = this.db.prepare(`
      SELECT project_id, engine, COUNT(*) AS turns,
        SUM(input_tokens + output_tokens + cache_read_tokens + cache_creation_tokens) AS tokens,
        COALESCE(SUM(cost_usd), 0) AS cost_usd
      FROM usage_turns t WHERE ${clause}
      GROUP BY project_id, engine ORDER BY tokens DESC LIMIT 20
    `).all(...params);
    const models = this.db.prepare(`
      SELECT s.model, t.engine, COUNT(*) AS api_calls,
        SUM(s.input_tokens + s.output_tokens + s.cache_read_tokens + s.cache_creation_tokens) AS tokens,
        SUM(s.cache_read_tokens) AS cache_read_tokens
      FROM usage_steps s JOIN usage_turns t ON t.id = s.turn_id
      WHERE ${clause} GROUP BY s.model, t.engine ORDER BY tokens DESC LIMIT 20
    `).all(...params);
    const modelCosts = this.db.prepare(`
      SELECT m.model, t.engine, COALESCE(SUM(m.cost_usd), 0) AS cost_usd
      FROM usage_model_usage m JOIN usage_turns t ON t.id = m.turn_id
      WHERE ${clause} GROUP BY m.model, t.engine
    `).all(...params);
    const costByModel = new Map(modelCosts.map((row) => [`${row.engine}\n${row.model}`, row.cost_usd]));
    for (const row of models) row.cost_usd = costByModel.get(`${row.engine}\n${row.model}`) || 0;
    const tools = this.db.prepare(`
      SELECT c.tool_name, COUNT(*) AS calls, SUM(c.input_chars) AS input_chars,
        SUM(c.result_chars) AS result_chars,
        CAST((SUM(c.result_chars) + 3) / 4 AS INTEGER) AS estimated_input_tokens,
        SUM(c.is_error) AS errors
      FROM usage_tool_calls c JOIN usage_turns t ON t.id = c.turn_id
      WHERE ${clause} GROUP BY c.tool_name
      ORDER BY estimated_input_tokens DESC, calls DESC LIMIT 30
    `).all(...params);
    const days = this.db.prepare(`
      SELECT strftime('%Y-%m-%d', t.started_at / 1000, 'unixepoch', 'localtime') AS day,
        SUM(input_tokens + output_tokens + cache_read_tokens + cache_creation_tokens) AS tokens,
        COALESCE(SUM(cost_usd), 0) AS cost_usd
      FROM usage_turns t WHERE ${clause} GROUP BY day ORDER BY day ASC
    `).all(...params);
    const historyLimit = Math.min(200, number(filters.limit) || 50);
    const historyRows = this.db.prepare(`
      SELECT id, project_id, session_id, engine, model, started_at, ended_at, status,
        input_tokens, output_tokens, cache_read_tokens, cache_creation_tokens,
        api_calls, tool_calls, subagent_tokens, cost_usd, duration_ms,
        cumulative_cost_usd, prompt_preview, prompt_chars,
        COALESCE((SELECT SUM(s.cache_metrics_available) FROM usage_steps s WHERE s.turn_id = t.id), 0) AS cache_metrics_calls
      FROM usage_turns t WHERE ${clause} ORDER BY started_at DESC LIMIT ? OFFSET ?
    `).all(...params, historyLimit + 1, number(filters.offset));
    const historyHasMore = historyRows.length > historyLimit;
    const history = historyRows.slice(0, historyLimit);
    return { summary, projects, models, tools, days, history, historyHasMore };
  }

  turnDetails(turnId) {
    const turn = this.db.prepare('SELECT * FROM usage_turns WHERE id = ?').get(turnId) || null;
    const steps = this.db.prepare('SELECT * FROM usage_steps WHERE turn_id = ? ORDER BY created_at, id').all(turnId);
    const tools = this.db.prepare('SELECT * FROM usage_tool_calls WHERE turn_id = ? ORDER BY started_at, id').all(turnId);
    const enrichedSteps = turn ? enrichSteps(turn, steps, tools) : steps;
    return {
      turn,
      steps: enrichedSteps,
      tools,
      diagnosis: turn ? diagnoseTurn(turn, enrichedSteps, tools) : null,
      models: this.db.prepare('SELECT * FROM usage_model_usage WHERE turn_id = ? ORDER BY cost_usd DESC').all(turnId),
    };
  }
}
