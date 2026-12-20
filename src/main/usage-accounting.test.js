import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it, vi } from 'vitest';
import { UsageTracker, normalizeUsage, toolInputPreview } from './usage-accounting.js';
import { UsageStore } from './usage-store.js';

describe('usage accounting', () => {
  it('normalizes Claude and Codex usage shapes without double-counting totals', () => {
    expect(normalizeUsage({
      input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 800,
      cache_creation_input_tokens: 50, total_tokens: 970,
    })).toEqual({
      inputTokens: 100, outputTokens: 20, cacheReadTokens: 800,
      cacheCreationTokens: 50, cacheMetricsAvailable: true,
    });
    expect(normalizeUsage({
      input_tokens: 1_000, cached_input_tokens: 800, cache_read_input_tokens: 0,
      output_tokens: 20, total_tokens: 1_020,
    }, { engine: 'codex' })).toEqual({
      inputTokens: 200, outputTokens: 20, cacheReadTokens: 800,
      cacheCreationTokens: 0, cacheMetricsAvailable: true,
    });
  });

  it('persists a turn, subagent usage, tools, and cost for diagnostics', () => {
    const store = new UsageStore(new DatabaseSync(':memory:'));
    const updates = vi.fn();
    let now = 1_000;
    const tracker = new UsageTracker({ store, now: () => ++now, onUpdate: updates });
    tracker.notePrompt('project-1', 'Inspect why cache reuse is low and fix the diagnostics.');

    tracker.handle('project-1', 'claude', {
      type: 'assistant', session_id: 'session-1', request_id: 'request-1', parent_tool_use_id: null,
      message: {
        model: 'claude-opus-5', modelContextWindow: 1_000_000,
        usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 500 },
        content: [{ type: 'tool_use', id: 'tool-1', name: 'Read', input: { file_path: '/tmp/a' } }],
      },
    });
    tracker.handle('project-1', 'claude', {
      type: 'assistant', parent_tool_use_id: 'tool-1',
      message: { model: 'claude-opus-5', usage: { input_tokens: 40, output_tokens: 10 }, content: [] },
    });
    tracker.handle('project-1', 'claude', {
      type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'tool-1', content: 'result' }] },
    });
    tracker.handle('project-1', 'claude', {
      type: 'assistant',
      message: { model: 'claude-opus-5', usage: { input_tokens: 5, output_tokens: 2 }, content: [] },
    });
    tracker.handle('project-1', 'claude', {
      type: 'result', subtype: 'success', total_cost_usd: 0.25, duration_ms: 900,
      modelUsage: { 'claude-opus-5': { inputTokens: 145, outputTokens: 32, costUSD: 0.25 } },
    });

    const data = store.dashboard({ since: 0 });
    expect(data.summary).toMatchObject({
      turns: 1, input_tokens: 145, output_tokens: 32, cache_read_tokens: 500,
      tool_calls: 1, subagent_tokens: 50, cost_usd: 0,
      cache_metrics_calls: 1, cache_metrics_missing_calls: 2,
      cache_measured_input_tokens: 100, cache_measured_read_tokens: 500,
    });
    expect(data.models[0]).toMatchObject({ model: 'claude-opus-5', cost_usd: 0 });
    expect(data.tools[0]).toMatchObject({
      tool_name: 'Read', calls: 1, result_chars: 6, estimated_input_tokens: 2,
    });
    expect(data.historyHasMore).toBe(false);
    const details = store.turnDetails(data.history[0].id);
    expect(details.turn).toMatchObject({
      prompt_preview: 'Inspect why cache reuse is low and fix the diagnostics.',
      prompt_chars: 55,
      cost_usd: null,
      cumulative_cost_usd: 0.25,
    });
    expect(details.steps[0]).toMatchObject({
      sequence: 1, operation: 'User prompt → Read', context_tokens: 600,
      context_delta: 600, context_window: 1_000_000,
    });
    expect(details.steps[2]).toMatchObject({ sequence: 3, operation: 'Read result → Final answer', tool_result_chars: 6 });
    expect(details.tools[0]).toMatchObject({ tool_name: 'Read', input_preview: '/tmp/a' });
    expect(details.diagnosis).toMatchObject({
      calls: 3, cache_read_tokens: 500, tool_result_chars: 6,
      subagent_calls: 1, subagent_tokens: 50,
    });
    expect(details.diagnosis.cost_breakdown).toEqual(expect.arrayContaining([
      expect.objectContaining({ key: 'cache_read', tokens: 500 }),
      expect.objectContaining({ key: 'output', tokens: 32 }),
    ]));
    expect(details.models[0]).toMatchObject({ model: 'claude-opus-5', cost_usd: null, cumulative_cost_usd: 0.25 });
    expect(updates).toHaveBeenCalled();

    tracker.handle('project-1', 'claude', {
      type: 'assistant',
      message: { model: 'claude-opus-5', usage: { input_tokens: 5, output_tokens: 2 }, content: [] },
    });
    tracker.handle('project-1', 'claude', {
      type: 'result', subtype: 'success', total_cost_usd: 0.40,
      modelUsage: { 'claude-opus-5': { inputTokens: 150, outputTokens: 34, costUSD: 0.40 } },
    });
    expect(store.dashboard({ since: 0 }).summary.cost_usd).toBeCloseTo(0.15);
    expect(store.dashboard({ since: 0, limit: 1 })).toMatchObject({
      history: [{ project_id: 'project-1' }],
      historyHasMore: true,
    });
    expect(store.dashboard({ since: 0, limit: 1, offset: 1 }).historyHasMore).toBe(false);
  });

  it('summarizes tool inputs without persisting credentials', () => {
    expect(toolInputPreview('Bash', { command: 'npm test', token: 'do-not-store' })).toBe('npm test');
    expect(toolInputPreview('Bash', { command: 'curl -H "Authorization: Bearer abc.def" --token xyz https://example.test' }))
      .toBe('curl -H "Authorization: [redacted]" --token [redacted] https://example.test');
    expect(toolInputPreview('Read', { file_path: '/tmp/file.js', offset: 20, limit: 10 }))
      .toBe('/tmp/file.js · lines 20–29');
    expect(toolInputPreview('Agent', { description: 'Inspect usage attribution', apiKey: 'secret' }))
      .toBe('Inspect usage attribution');
    expect(toolInputPreview('Custom', { query: 'safe', password: 'hidden', count: 2 }))
      .toBe('query: safe · count: 2');
  });

  it('deduplicates repeated Codex last-usage notifications in one step', () => {
    const store = new UsageStore(new DatabaseSync(':memory:'));
    const tracker = new UsageTracker({ store, now: () => 10 });
    const event = { type: 'assistant', message: { model: 'gpt-5-codex', content: [], usage: { input_tokens: 80, output_tokens: 5 } } };
    tracker.handle('project-1', 'codex', event);
    tracker.handle('project-1', 'codex', event);
    tracker.handle('project-1', 'codex', { type: 'result', subtype: 'success' });
    expect(store.dashboard({ since: 0 }).summary).toMatchObject({ input_tokens: 80, output_tokens: 5, api_calls: 1 });
  });

  it('deduplicates repeated Claude assistant events by provider request id', () => {
    const store = new UsageStore(new DatabaseSync(':memory:'));
    let now = 100;
    const tracker = new UsageTracker({ store, now: () => ++now });
    const event = {
      type: 'assistant', request_id: 'request-1',
      message: {
        model: 'claude-opus-5',
        usage: { input_tokens: 2, output_tokens: 20, cache_read_input_tokens: 630_000 },
        content: [{ type: 'tool_use', id: 'tool-1', name: 'Bash', input: { command: 'pwd' } }],
      },
    };
    tracker.handle('project-1', 'claude', event);
    tracker.handle('project-1', 'claude', event);
    tracker.handle('project-1', 'claude', {
      type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'tool-1', content: 'ok' }] },
    });
    tracker.handle('project-1', 'claude', {
      type: 'assistant', request_id: 'request-2',
      message: {
        model: 'claude-opus-5', usage: { input_tokens: 2, output_tokens: 10, cache_read_input_tokens: 631_000 }, content: [],
      },
    });
    tracker.handle('project-1', 'claude', { type: 'result', subtype: 'success', total_cost_usd: 2 });

    const dashboard = store.dashboard({ since: 0 });
    expect(dashboard.summary).toMatchObject({ api_calls: 2, tool_calls: 1, cache_read_tokens: 1_261_000 });
    const details = store.turnDetails(dashboard.history[0].id);
    expect(details.steps).toHaveLength(2);
    expect(details.steps[0]).toMatchObject({ operation: 'Turn start → Bash' });
    expect(details.steps[1]).toMatchObject({ operation: 'Bash result → Final answer', tool_result_chars: 2 });
  });

  it('splits Codex cached input without changing the provider total', () => {
    const store = new UsageStore(new DatabaseSync(':memory:'));
    const tracker = new UsageTracker({ store, now: () => 10 });
    tracker.handle('project-1', 'codex', {
      type: 'assistant',
      message: {
        model: 'gpt-5-codex', content: [],
        usage: { input_tokens: 1_000, cached_input_tokens: 800, cache_read_input_tokens: 0, output_tokens: 20 },
      },
    });
    tracker.handle('project-1', 'codex', { type: 'result', subtype: 'success' });
    expect(store.dashboard({ since: 0 }).summary).toMatchObject({
      input_tokens: 200, output_tokens: 20, cache_read_tokens: 800,
      cache_metrics_calls: 1, cache_metrics_missing_calls: 0,
      cache_measured_input_tokens: 200, cache_measured_read_tokens: 800,
    });
  });

  it('migrates cumulative Claude costs and duplicate historical requests', () => {
    const db = new DatabaseSync(':memory:');
    db.exec(`
      CREATE TABLE usage_turns (
        id TEXT PRIMARY KEY, project_id TEXT NOT NULL, session_id TEXT, engine TEXT NOT NULL,
        model TEXT, started_at INTEGER NOT NULL, ended_at INTEGER, status TEXT NOT NULL DEFAULT 'running',
        input_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0,
        cache_read_tokens INTEGER NOT NULL DEFAULT 0, cache_creation_tokens INTEGER NOT NULL DEFAULT 0,
        api_calls INTEGER NOT NULL DEFAULT 0, tool_calls INTEGER NOT NULL DEFAULT 0,
        subagent_tokens INTEGER NOT NULL DEFAULT 0, cost_usd REAL, duration_ms INTEGER, num_turns INTEGER,
        prompt_preview TEXT, prompt_chars INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE usage_steps (
        id INTEGER PRIMARY KEY AUTOINCREMENT, turn_id TEXT NOT NULL, request_id TEXT,
        created_at INTEGER NOT NULL, model TEXT, input_tokens INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0, cache_read_tokens INTEGER NOT NULL DEFAULT 0,
        cache_creation_tokens INTEGER NOT NULL DEFAULT 0, cache_metrics_available INTEGER NOT NULL DEFAULT 0,
        context_window INTEGER NOT NULL DEFAULT 0, is_subagent INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE usage_tool_calls (
        id INTEGER PRIMARY KEY AUTOINCREMENT, turn_id TEXT NOT NULL, tool_use_id TEXT,
        tool_name TEXT NOT NULL, started_at INTEGER NOT NULL, ended_at INTEGER,
        input_chars INTEGER NOT NULL DEFAULT 0, result_chars INTEGER NOT NULL DEFAULT 0,
        is_error INTEGER NOT NULL DEFAULT 0, attributed_output_tokens INTEGER NOT NULL DEFAULT 0,
        UNIQUE(turn_id, tool_use_id)
      );
      CREATE TABLE usage_model_usage (
        turn_id TEXT NOT NULL, model TEXT NOT NULL, input_tokens INTEGER NOT NULL DEFAULT 0,
        output_tokens INTEGER NOT NULL DEFAULT 0, cache_read_tokens INTEGER NOT NULL DEFAULT 0,
        cache_creation_tokens INTEGER NOT NULL DEFAULT 0, cost_usd REAL, PRIMARY KEY(turn_id, model)
      );
      INSERT INTO usage_turns(id, project_id, session_id, engine, model, started_at, ended_at, cost_usd)
      VALUES ('turn-1', 'project-1', 'session-1', 'claude', 'claude-opus-5', 100, 200, 1.0),
             ('turn-2', 'project-1', 'session-1', 'claude', 'claude-opus-5', 300, 400, 3.5);
      INSERT INTO usage_steps(turn_id, request_id, created_at, model, input_tokens, output_tokens, cache_read_tokens)
      VALUES ('turn-2', 'request-1', 310, 'claude-opus-5', 2, 5, 600000),
             ('turn-2', 'request-1', 320, 'claude-opus-5', 2, 5, 600000);
      INSERT INTO usage_model_usage(turn_id, model, cost_usd)
      VALUES ('turn-1', 'claude-opus-5', 1.0), ('turn-2', 'claude-opus-5', 3.5);
    `);

    const store = new UsageStore(db);
    expect(store.turnDetails('turn-1').turn).toMatchObject({ cost_usd: null, cumulative_cost_usd: 1 });
    const second = store.turnDetails('turn-2');
    expect(second.turn).toMatchObject({ cost_usd: 2.5, cumulative_cost_usd: 3.5, api_calls: 1 });
    expect(second.steps).toHaveLength(1);
    expect(second.models[0]).toMatchObject({ cost_usd: 2.5, cumulative_cost_usd: 3.5 });
  });
});
