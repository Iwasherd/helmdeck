<svelte:options runes={true} />

<script>
  import { onMount } from 'svelte';
  import { state } from '../../entities/session/session.js';
  import { usageStore } from './model.svelte.js';
  import {
    cacheDiagnosis, cacheUsageStats, closeUsage, formatTokens, initUsageMonitoring,
    loadMoreUsage, loadUsage, loadUsageLimits, selectUsageTurn, setUsageFilter, totalTokens,
    usageLimitWindows,
  } from './usage.js';

  onMount(initUsageMonitoring);

  const money = (value) => `$${Number(value || 0).toFixed(Number(value || 0) >= 10 ? 0 : 2)}`;
  const percent = (value) => value == null ? '—' : `${Math.round(Number(value))}%`;
  const when = (value) => value ? new Date(value).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '—';
  const duration = (value) => value ? `${(Number(value) / 1000).toFixed(1)}s` : '—';
  const clock = (value) => value ? new Date(Number(value)).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—';
  const signedTokens = (value) => `${Number(value || 0) >= 0 ? '+' : '−'}${formatTokens(Math.abs(Number(value || 0)))}`;
  const requestMeta = (step) => {
    const parts = [clock(step.created_at), `${formatTokens(step.context_tokens)} context (${signedTokens(step.context_delta)})`];
    if (Number(step.context_window || 0) > 0) parts.push(`${Math.round(Number(step.context_tokens || 0) / Number(step.context_window) * 100)}% of window`);
    parts.push(`${formatTokens(step.cache_read_tokens)} reused`, `${formatTokens(step.cache_creation_tokens)} newly cached`, `${formatTokens(step.input_tokens)} fresh`, `${formatTokens(step.output_tokens)} response`);
    if (Number(step.tool_result_chars || 0) > 0) parts.push(`${formatTokens(step.tool_result_chars)} chars from previous tool`);
    if (Number(step.tool_errors || 0) > 0) parts.push(`${step.tool_errors} errors`);
    return parts.join(' · ');
  };
  const impact = (step) => `${Math.round(Number(step.impact_share || 0))}% of turn${step.allocated_cost_usd == null ? '' : ` · ≈${money(step.allocated_cost_usd)}`}`;
  const toolContext = (step) => {
    const cause = (step.related_tools || []).map((tool) => `${tool.name}${tool.input_preview ? `: ${tool.input_preview}` : ''}`);
    const called = (step.called_tools || []).map((tool) => `${tool.name}${tool.input_preview ? `: ${tool.input_preview}` : ''}`);
    if (cause.length) return `Triggered after ${cause.join(', ')}`;
    if (called.length) return `Model called ${called.join(', ')}`;
    return '';
  };
  const diagnosisText = (d) => {
    if (!d) return '';
    if (d.main_driver === 'subagent_work') return `Subagents were the main driver: ${d.subagent_calls} model calls used ${formatTokens(d.subagent_tokens)} tokens. Their count is not capped.`;
    if (d.main_driver === 'long_context_loop') return `The main driver was the existing ${formatTokens(d.average_context_tokens)} context being reread after every model/tool round trip.`;
    if (d.main_driver === 'cache_build') return 'The main driver was creating new prompt cache entries.';
    if (d.main_driver === 'large_tool_results') return 'Large tool results expanded the next model requests.';
    if (d.main_driver === 'large_output') return 'The model response itself was the main driver.';
    return 'Repeated model calls were the main driver.';
  };
  const summaryTokens = () => totalTokens(usageStore.dashboard.summary);
  const cacheStats = () => cacheUsageStats(usageStore.dashboard.summary || {});
  const cacheSubtitle = () => {
    const cache = cacheStats();
    if (!cache.available) return 'Provider cache split unavailable';
    const suffix = cache.missingCalls ? ` · ${cache.missingCalls} calls unmeasured` : cache.warming ? ' · warming up' : '';
    return `${formatTokens(cache.readTokens)} cached input${suffix}`;
  };
  const maxDay = () => Math.max(1, ...usageStore.dashboard.days.map((day) => Number(day.tokens || 0)));
  const resetLabel = (value) => value ? `resets ${when(value)}` : 'reset unavailable';
  const visibleLimits = () => usageLimitWindows(usageStore.limits, usageStore.engine);
</script>

<svelte:window onkeydown={(event) => { if (usageStore.open && event.key === 'Escape') closeUsage(); }} />

{#if usageStore.open}
  <div class="usage-overlay" role="presentation">
    <button class="usage-scrim" aria-label="Close token usage" onclick={closeUsage}></button>
    <div class="usage-modal" role="dialog" aria-modal="true" aria-label="Token usage diagnostics" tabindex="-1">
      <header class="usage-head">
        <div>
          <h2><span class="i-lucide-chart-no-axes-combined"></span> Token usage</h2>
          <p>See when context grows, which projects and models drive limits, and what tool loops cost.</p>
        </div>
        <div class="usage-actions">
          <button title="Refresh" onclick={() => Promise.all([loadUsage(), loadUsageLimits(true)])}><span class="i-lucide-refresh-cw"></span></button>
          <button title="Close" onclick={closeUsage}><span class="i-lucide-x"></span></button>
        </div>
      </header>

      <div class="usage-filters">
        <div class="range-tabs">
          {#each ['1', '7', '30', 'all'] as range}
            <button class:active={usageStore.range === range} onclick={() => setUsageFilter('range', range)}>
              {range === '1' ? 'Today' : range === 'all' ? 'All' : `${range} days`}
            </button>
          {/each}
        </div>
        <select aria-label="Project" value={usageStore.projectId} onchange={(e) => setUsageFilter('projectId', e.currentTarget.value)}>
          <option value="">All projects</option>
          {#each state.projects as project (project.id)}<option value={project.id}>{project.name}</option>{/each}
        </select>
        <select aria-label="Engine" value={usageStore.engine} onchange={(e) => setUsageFilter('engine', e.currentTarget.value)}>
          <option value="">All agents</option>
          <option value="claude">Claude</option>
          <option value="codex">Codex</option>
          <option value="grok">Grok</option>
        </select>
      </div>

      {#if usageStore.error}<div class="usage-error">{usageStore.error}</div>{/if}
      {#if usageStore.limitNotice}<div class="usage-notice"><span class="i-lucide-info"></span>{usageStore.limitNotice}</div>{/if}
      {#if usageStore.loading}<div class="usage-loading"><span class="i-lucide-loader-circle"></span> Loading usage history…</div>{/if}

      <div class="usage-scroll">
        <section class="limit-grid">
          {#each visibleLimits() as limit (limit.id)}
            <article class="limit-card">
              <div class="limit-label">{limit.label} limit</div>
              <div class="limit-value">{percent(limit.utilization)}</div>
              <div class="progress"><i style={`width:${Math.min(100, limit.utilization || 0)}%`}></i></div>
              <small>{resetLabel(limit.resetsAt)}{limit.planType ? ` · ${limit.planType}` : ''}</small>
            </article>
          {/each}
          <article class="metric"><span>Total tokens</span><strong>{formatTokens(summaryTokens())}</strong><small>{usageStore.dashboard.summary?.api_calls || 0} model calls</small></article>
          <article class="metric"><span>Claude cost</span><strong>{money(usageStore.dashboard.summary?.cost_usd)}</strong><small>{Number(usageStore.dashboard.summary?.cost_baseline_turns || 0) > 0 ? `${usageStore.dashboard.summary.cost_baseline_turns} baseline turns excluded` : 'SDK session-cost deltas'}</small></article>
          <article class="metric"><span>Cache reuse</span><strong>{cacheStats().rate == null ? 'N/A' : `${cacheStats().rate}%`}</strong><small>{cacheSubtitle()}</small></article>
          <article class="metric"><span>Subagent work</span><strong>{formatTokens(usageStore.dashboard.summary?.subagent_tokens)}</strong><small>{usageStore.dashboard.summary?.subagent_calls || 0} subagent model calls · no count cap</small></article>
        </section>

        {#if usageStore.dashboard.projects.length}
          <section class="diagnosis">
            <span class="i-lucide-lightbulb"></span>
            <div><strong>Largest driver: {usageStore.dashboard.projects[0].project_name}</strong>
              <p>{formatTokens(usageStore.dashboard.projects[0].tokens)} tokens in this range. {cacheDiagnosis(usageStore.dashboard.summary)}</p>
            </div>
          </section>
        {/if}

        <div class="usage-columns">
          <section class="usage-panel">
            <h3>Projects</h3>
            <div class="rank-list">
              {#each usageStore.dashboard.projects as row (row.project_id + row.engine)}
                <div class="rank-row"><span><strong>{row.project_name}</strong><small>{row.engine} · {row.turns} turns</small></span><b>{formatTokens(row.tokens)}</b></div>
              {:else}<div class="empty">No recorded usage yet.</div>{/each}
            </div>
          </section>
          <section class="usage-panel">
            <h3>Models</h3>
            <div class="rank-list">
              {#each usageStore.dashboard.models as row (row.model + row.engine)}
                <div class="rank-row"><span><strong>{row.model || 'default'}</strong><small>{row.engine} · {row.api_calls} calls{row.cost_usd ? ` · ${money(row.cost_usd)}` : ''}</small></span><b>{formatTokens(row.tokens)}</b></div>
              {:else}<div class="empty">No model data yet.</div>{/each}
            </div>
          </section>
          <section class="usage-panel tools-panel">
            <h3>Operations <small>estimated context added by results</small></h3>
            <div class="rank-list">
              {#each usageStore.dashboard.tools as row (row.tool_name)}
                <div class="rank-row"><span><strong>{row.tool_name}</strong><small>{row.calls} calls · {formatTokens(row.result_chars)} result chars{row.errors ? ` · ${row.errors} errors` : ''}</small></span><b>≈{formatTokens(row.estimated_input_tokens)} input tok</b></div>
              {:else}<div class="empty">No tool calls in this range.</div>{/each}
            </div>
          </section>
        </div>

        <section class="usage-panel trend-panel">
          <h3>When usage spiked</h3>
          <div class="trend">
            {#each usageStore.dashboard.days as day (day.day)}
              <div class="day" title={`${day.day}: ${formatTokens(day.tokens)} tokens · ${money(day.cost_usd)}`}>
                <div class="bar"><i style={`height:${Math.max(3, Number(day.tokens || 0) / maxDay() * 100)}%`}></i></div>
                <span>{day.day.slice(5)}</span>
              </div>
            {:else}<div class="empty">History starts recording with the next model response.</div>{/each}
          </div>
        </section>

        <section class="usage-panel history-panel">
          <h3>Turn history <small>click a row to inspect requests and tools</small></h3>
          <div class="history-list">
            {#each usageStore.dashboard.history as turn (turn.id)}
              <button class="history-row" class:active={usageStore.selectedTurnId === turn.id} onclick={() => selectUsageTurn(turn.id)}>
                <span class="history-main"><strong>{turn.project_name}</strong>{#if turn.prompt_preview}<small class="history-prompt">{turn.prompt_preview}</small>{/if}<small>{when(turn.started_at)} · {turn.model || turn.engine}</small></span>
                <span>{turn.api_calls} calls</span><span>{turn.tool_calls} tools</span>
                <b>{formatTokens(totalTokens(turn))}</b><b>{turn.cost_usd == null ? '—' : money(turn.cost_usd)}</b>
              </button>
              {#if usageStore.selectedTurnId === turn.id && usageStore.details}
                {@const d = usageStore.details.diagnosis}
                <div class="turn-details">
                  {#if d}
                    <div class="turn-diagnosis">
                      <strong>What consumed the limit</strong>
                      <b>{d.cost_usd == null ? 'turn baseline unavailable' : `${money(d.cost_usd)} added this turn`}</b>
                      <p>{d.calls} real model calls · average {formatTokens(d.average_context_tokens)} context each · {formatTokens(d.cache_read_tokens)} reused across calls.</p>
                      <p>{diagnosisText(d)} Tools returned only {formatTokens(d.tool_result_chars)} characters (≈{formatTokens(d.estimated_tool_result_tokens)} tokens).</p>
                      {#if Number(d.calls_over_guardian || 0) > 0}<p><strong>{d.calls_over_guardian} calls exceeded the {formatTokens(d.guardian_threshold_tokens)} context guardian.</strong> About {formatTokens(d.avoidable_cache_read_tokens)} repeated cache-read tokens were above that threshold; new sessions auto-compact there.</p>{/if}
                      {#if d.cost_breakdown?.length}
                        <div class="cost-breakdown">
                          {#each d.cost_breakdown as bucket (bucket.key)}
                            <span><i>{bucket.label}</i><b>{formatTokens(bucket.tokens)} · ≈{Math.round(bucket.share)}%{bucket.allocated_cost_usd == null ? '' : ` · ${money(bucket.allocated_cost_usd)}`}</b></span>
                          {/each}
                        </div>
                      {/if}
                      {#if d.cumulative_cost_usd != null}<small>Session total after this turn: {money(d.cumulative_cost_usd)}. Per-request dollars below are approximate allocations of the measured turn delta.</small>{/if}
                    </div>
                  {/if}
                  <div class="detail-summary">{duration(turn.duration_ms)} · {Number(turn.cache_metrics_calls || 0) > 0 ? `${formatTokens(turn.cache_read_tokens)} cache read · ${formatTokens(turn.cache_creation_tokens)} cache write` : 'cache metrics unavailable'}</div>
                  {#each usageStore.details.steps as step}
                    <div class="detail-row request-row"><span><strong>#{step.sequence} · {step.operation}</strong><small>{requestMeta(step)}</small>{#if toolContext(step)}<small class="tool-context">{toolContext(step)}</small>{/if}</span><b>{impact(step)}</b></div>
                  {/each}
                  {#each usageStore.details.tools as tool}
                    <div class="detail-row"><span>{tool.tool_name}{tool.input_preview ? ` · ${tool.input_preview}` : ''} · {formatTokens(tool.result_chars)} result chars</span><b>≈{formatTokens(Math.ceil(Number(tool.result_chars || 0) / 4))} input tok</b></div>
                  {/each}
                </div>
              {/if}
            {:else}<div class="empty">No completed turns in this range.</div>{/each}
          </div>
          {#if usageStore.dashboard.historyHasMore}
            <button class="usage-load-more" disabled={usageStore.loading} onclick={loadMoreUsage}>Load older turns</button>
          {/if}
        </section>
      </div>
    </div>
  </div>
{/if}

<style>
  .usage-overlay { position: fixed; inset: 0; z-index: 12000; display: grid; place-items: center; padding: 24px; }
  .usage-scrim { position: absolute; inset: 0; width: 100%; height: 100%; border: 0; background: color-mix(in srgb, #05070b 70%, transparent); backdrop-filter: blur(7px); }
  .usage-modal { position: relative; width: min(1180px, 96vw); height: min(860px, 92vh); display: flex; flex-direction: column; overflow: hidden; border: 1px solid var(--line); border-radius: 16px; background: var(--panel); box-shadow: 0 28px 90px #0008; color: var(--ink); }
  .usage-head { display: flex; justify-content: space-between; gap: 20px; padding: 20px 22px 14px; border-bottom: 1px solid var(--line); }
  h2 { display: flex; align-items: center; gap: 9px; margin: 0; font-size: 20px; } h2 span { width: 20px; }
  .usage-head p { margin: 5px 0 0; color: var(--ink-3); font-size: 12.5px; }
  .usage-actions { display: flex; gap: 6px; }.usage-actions button { width: 32px; height: 32px; display: grid; place-items: center; border: 1px solid var(--line); border-radius: 8px; background: var(--panel-2); color: var(--ink-2); cursor: pointer; }
  .usage-filters { display: flex; gap: 8px; align-items: center; padding: 11px 22px; border-bottom: 1px solid var(--line); }
  .range-tabs { display: flex; padding: 3px; border-radius: 8px; background: var(--panel-2); }.range-tabs button { border: 0; border-radius: 6px; padding: 6px 10px; background: transparent; color: var(--ink-3); cursor: pointer; }.range-tabs button.active { background: var(--panel); color: var(--ink); box-shadow: 0 1px 4px #0003; }
  select { height: 32px; border: 1px solid var(--line); border-radius: 7px; background: var(--panel-2); color: var(--ink); padding: 0 28px 0 9px; }
  .usage-scroll { overflow: auto; padding: 16px 22px 28px; }
  .usage-loading,.usage-error,.usage-notice { padding: 9px 22px; border-bottom: 1px solid var(--line); color: var(--ink-3); }.usage-loading span { display: inline-block; animation: spin .8s linear infinite; }.usage-error { color: var(--del); }.usage-notice { display: flex; gap: 7px; align-items: center; color: #e4b95f; background: color-mix(in srgb, #a66b00 13%, transparent); }.usage-notice span { width: 15px; }
  .usage-load-more { display: block; margin: 12px auto 0; padding: 7px 14px; border: 1px solid var(--line); border-radius: 8px; background: var(--panel-2); color: var(--ink-2); cursor: pointer; }.usage-load-more:disabled { opacity: .55; cursor: default; }
  .limit-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; }
  .limit-card,.metric,.usage-panel,.diagnosis { border: 1px solid var(--line); border-radius: 10px; background: var(--panel-2); }
  .limit-card,.metric { min-height: 106px; padding: 13px; }.limit-label,.metric span { color: var(--ink-3); font-size: 11.5px; }.limit-value,.metric strong { display: block; margin-top: 9px; font: 700 24px/1 var(--mono); }.metric small,.limit-card small { display: block; margin-top: 8px; color: var(--ink-3); font-size: 10.5px; }
  .progress { height: 5px; margin-top: 12px; overflow: hidden; border-radius: 4px; background: var(--panel-3); }.progress i { display: block; height: 100%; border-radius: inherit; background: var(--accent); }
  .diagnosis { display: flex; gap: 10px; align-items: flex-start; margin-top: 12px; padding: 12px 14px; background: color-mix(in srgb, var(--accent-soft) 55%, var(--panel-2)); border-color: var(--accent-line); }.diagnosis > span { width: 17px; color: var(--accent); }.diagnosis p { margin: 3px 0 0; color: var(--ink-3); font-size: 12px; }
  .usage-columns { display: grid; grid-template-columns: .8fr .9fr 1.3fr; gap: 10px; margin-top: 12px; }.usage-panel { padding: 13px; min-width: 0; }
  h3 { margin: 0 0 10px; font-size: 13px; } h3 small { margin-left: 6px; color: var(--ink-3); font-weight: 400; }
  .rank-list { display: grid; gap: 2px; }.rank-row { min-height: 43px; display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 6px 7px; border-radius: 7px; }.rank-row:hover { background: var(--panel-3); }.rank-row span { min-width: 0; }.rank-row strong,.rank-row small { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }.rank-row strong { font-size: 12px; }.rank-row small { margin-top: 3px; color: var(--ink-3); font-size: 10.5px; }.rank-row b { flex: none; font: 600 11.5px var(--mono); }
  .trend-panel,.history-panel { margin-top: 12px; }.trend { height: 132px; display: flex; align-items: stretch; gap: 5px; }.day { min-width: 22px; flex: 1; display: flex; flex-direction: column; align-items: center; gap: 5px; }.bar { flex: 1; width: 100%; display: flex; align-items: flex-end; overflow: hidden; border-radius: 5px; background: var(--panel-3); }.bar i { width: 100%; min-height: 3px; background: linear-gradient(to top, var(--accent), color-mix(in srgb, var(--accent) 35%, transparent)); }.day span { color: var(--ink-3); font: 9px var(--mono); }
  .history-list { display: grid; gap: 3px; }.history-row { width: 100%; display: grid; grid-template-columns: minmax(220px, 1fr) 80px 80px 80px 70px; align-items: center; gap: 8px; padding: 9px; border: 1px solid transparent; border-radius: 8px; background: transparent; color: var(--ink-2); text-align: left; cursor: pointer; }.history-row:hover,.history-row.active { background: var(--panel-3); border-color: var(--line); }.history-main strong,.history-main small { display: block; }.history-main small { margin-top: 3px; color: var(--ink-3); font-size: 10.5px; }.history-row > span:not(.history-main),.history-row > b { font: 11px var(--mono); text-align: right; }
  .history-main .history-prompt { max-width: 520px; overflow: hidden; color: var(--ink-2); text-overflow: ellipsis; white-space: nowrap; }
  .turn-details { margin: -1px 8px 6px; padding: 9px 12px; border-left: 2px solid var(--accent); background: var(--panel-3); }.detail-summary { margin-bottom: 7px; color: var(--ink-3); font-size: 10.5px; }.detail-row { display: flex; justify-content: space-between; padding: 4px 0; font-size: 11.5px; }.detail-row b { font-family: var(--mono); }.empty { padding: 16px 8px; color: var(--ink-3); font-size: 12px; }
  .turn-diagnosis { margin-bottom: 10px; padding: 10px 12px; border: 1px solid var(--accent-line); border-radius: 8px; background: color-mix(in srgb, var(--accent-soft) 55%, var(--panel-2)); }.turn-diagnosis > strong,.turn-diagnosis > b { display: block; }.turn-diagnosis > b { margin-top: 4px; color: var(--accent); font: 700 13px var(--mono); }.turn-diagnosis p { margin: 5px 0 0; color: var(--ink-2); font-size: 11px; line-height: 1.4; }.turn-diagnosis small { display: block; margin-top: 6px; color: var(--ink-3); font-size: 9.5px; }
  .cost-breakdown { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 4px 10px; margin-top: 8px; padding-top: 7px; border-top: 1px solid var(--accent-line); }.cost-breakdown span { display: flex; justify-content: space-between; gap: 8px; font-size: 10px; }.cost-breakdown i { color: var(--ink-3); font-style: normal; }.cost-breakdown b { font-family: var(--mono); }
  .tool-context { color: var(--accent) !important; }
  .request-row { align-items: flex-start; padding-block: 7px; }.request-row span { min-width: 0; }.request-row strong,.request-row small { display: block; }.request-row strong { font-size: 11.5px; }.request-row small { margin-top: 3px; color: var(--ink-3); font-size: 10px; line-height: 1.35; }.request-row > b { flex: none; padding-top: 1px; }
  @keyframes spin { to { transform: rotate(360deg); } }
  @media (max-width: 900px) { .limit-grid { grid-template-columns: repeat(2, 1fr); }.usage-columns { grid-template-columns: 1fr; }.history-row { grid-template-columns: 1fr 70px 70px; }.history-row > :nth-child(2),.history-row > :nth-child(3) { display: none; } }
</style>
