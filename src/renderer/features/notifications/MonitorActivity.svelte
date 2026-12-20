<script>
  import { onMount } from 'svelte';
  import deck from '../../shared/ipc/deck.js';
  import { ago, dispatchOutcome, summarizeMonitorActivity } from './monitor-summary.js';
  let { onOpen = async () => {} } = $props();
  let activity = $state(null);
  let error = $state('');
  let now = $state(Date.now());
  const summary = $derived(summarizeMonitorActivity(activity, now));
  const peak = $derived(Math.max(1, ...summary.hours.map((hour) => hour.events)));
  const KIND = { ci: 'CI', comments: 'Comments', conflict: 'Conflict' };
  const hourLabel = (at) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  async function open(entry) {
    error = '';
    try { await onOpen({ projectId: entry.projectId, dir: entry.dir }); }
    catch (e) { error = e?.message || 'Could not open project'; }
  }
  onMount(() => {
    let active = true;
    const unsubscribe = deck.onMonitorActivityChanged?.((value) => { activity = value; now = Date.now(); });
    Promise.resolve().then(() => deck.monitorActivity?.()).then((value) => { if (active && value) activity = value; })
      .catch(() => { if (active) error = 'Could not load monitor activity'; });
    const timer = setInterval(() => { now = Date.now(); }, 30_000);
    return () => { active = false; unsubscribe?.(); clearInterval(timer); };
  });
</script>

<div class="monitor">
  {#if error}<p role="alert">{error}</p>{/if}
  {#if !summary.last}
    <p>No MR monitor checks recorded yet.</p>
  {:else}
    <div class="status" class:stale={summary.stale}>
      <span class={summary.stale ? 'i-lucide-alert-triangle' : 'i-lucide-activity'}></span>
      <span>Last check {ago(summary.last.finishedAt || summary.last.startedAt, now)}
        · {((summary.last.durationMs || 0) / 1000).toFixed(1)} s
        · {summary.last.checkouts ?? 0} checkouts · {summary.last.mrs ?? 0} open MRs</span>
      {#if summary.nextAt}<span class="muted">next ≈ {hourLabel(summary.nextAt)}</span>{/if}
    </div>
    <div class="tiles" aria-label="Last 24 hours">
      <div><b>{summary.totals.checks}</b><span>checks</span></div>
      <div><b>{summary.totals.events}</b><span>events</span></div>
      <div><b>{summary.totals.tasks.ci + summary.totals.tasks.comments + summary.totals.tasks.conflict}</b><span>tasks sent</span></div>
      <div><b>{summary.totals.delivered}</b><span>delivered</span></div>
      <div class:warn={summary.totals.failed}><b>{summary.totals.failed}</b><span>failed</span></div>
    </div>
    <div class="breakdown muted">
      24 h · CI {summary.totals.tasks.ci} · comments {summary.totals.tasks.comments} · conflicts {summary.totals.tasks.conflict}
      · waiting {summary.totals.waiting} · check errors {summary.totals.errors}
    </div>
    <figure>
      <figcaption>Events per hour, last 24 h</figcaption>
      <div class="chart" role="img" aria-label={`Events per hour: ${summary.hours.map((h) => h.events).join(', ')}`}>
        {#each summary.hours as hour (hour.at)}
          <div class="col" title={`${hourLabel(hour.at)} — ${hour.checks} checks, ${hour.events} events, ${hour.tasks} tasks`}>
            <div class="bar-area">
              {#if hour.events}<div class="bar" style={`height:${Math.max(8, (hour.events / peak) * 100)}%`}></div>{/if}
            </div>
            <div class="alive" style={`opacity:${hour.checks ? 0.25 + Math.min(1, hour.checks / 12) * 0.75 : 0.08}`}></div>
          </div>
        {/each}
      </div>
      <div class="axis muted"><span>{hourLabel(summary.hours[0].at)}</span><span>peak {peak}</span><span>now</span></div>
      <div class="legend muted"><span class="swatch bar-swatch"></span>events <span class="swatch alive-swatch"></span>checks ran (darker = more)</div>
    </figure>
    {#if summary.last.errors?.length}
      <details>
        <summary>Errors in the last check ({summary.last.errorCount ?? summary.last.errors.length})</summary>
        <ul class="errors">{#each summary.last.errors as line}<li>{line}</li>{/each}</ul>
      </details>
    {/if}
  {/if}
  <h4>Dispatched tasks</h4>
  <div class="dispatches">
    {#each summary.dispatches as entry (entry.id)}
      <button class="dispatch" onclick={() => open(entry)}>
        <span class="row">
          <span class="kind">{KIND[entry.kind] || entry.kind}</span>
          <span class="project">{entry.projectName || entry.dir}</span>
          <span class="state {dispatchOutcome(entry.status)}">{entry.status}</span>
        </span>
        <span class="label">{entry.label}</span>
        <span class="history muted">{entry.history.map((step) => `${step.status} ${hourLabel(step.at)}`).join(' → ')}{entry.detail ? ` · ${entry.detail}` : ''}</span>
      </button>
    {:else}
      <p>No tasks dispatched yet. Tasks appear when a checkout gets a new CI failure, review comment or conflict.</p>
    {/each}
  </div>
</div>

<style>
  .monitor { overflow-y: auto; min-height: 0; padding: 10px 12px 12px; display: grid; gap: 10px; font-size: 12px; }
  .muted { opacity: .65; font-size: 11px; }
  .status { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; line-height: 1.5; }
  .status.stale { color: #eead72; }
  .tiles { display: grid; grid-template-columns: repeat(5, 1fr); gap: 6px; }
  .tiles div { display: grid; gap: 2px; padding: 8px 6px; border: 1px solid var(--line-strong, #33403f); border-radius: 6px; text-align: center; }
  .tiles b { font-size: 18px; font-weight: 600; font-variant-numeric: tabular-nums; }
  .tiles span { font-size: 10px; opacity: .65; }
  .tiles .warn b { color: #eead72; }
  figure { margin: 0; display: grid; gap: 4px; }
  figcaption { font-size: 11px; font-weight: 600; }
  .chart { display: grid; grid-template-columns: repeat(24, 1fr); gap: 2px; height: 72px; }
  .col { display: grid; grid-template-rows: 1fr 6px; gap: 3px; cursor: default; }
  .col:hover .bar-area { background: var(--panel-2, #ffffff08); }
  .bar-area { display: flex; align-items: flex-end; border-bottom: 1px solid var(--line-strong, #33403f); }
  .bar { width: 100%; background: var(--accent, #4bc2a1); border-radius: 4px 4px 0 0; }
  .alive { background: var(--accent, #4bc2a1); border-radius: 2px; }
  .axis { display: flex; justify-content: space-between; }
  .legend { display: flex; align-items: center; gap: 6px; }
  .swatch { display: inline-block; width: 10px; height: 10px; border-radius: 2px; background: var(--accent, #4bc2a1); }
  .alive-swatch { height: 4px; opacity: .5; margin-left: 8px; }
  details summary { cursor: pointer; color: #eead72; }
  .errors { margin: 6px 0 0; padding-left: 16px; display: grid; gap: 3px; overflow-wrap: anywhere; font-size: 11px; }
  h4 { margin: 4px 0 0; font-size: 12px; }
  .dispatches { display: grid; }
  .dispatch { width: 100%; padding: 8px 0; display: grid; gap: 3px; text-align: left; border: 0; border-bottom: 1px solid var(--line-strong, #33403f); background: transparent; color: inherit; cursor: pointer; overflow-wrap: anywhere; }
  .dispatch:hover { background: var(--panel-2, #ffffff08); }
  .row { display: flex; gap: 6px; align-items: baseline; }
  .kind { font-size: 10px; padding: 0 4px; border: 1px solid var(--line-strong, #33403f); border-radius: 4px; }
  .project { flex: 1; font-weight: 600; }
  .state { font-size: 10px; }
  .state.failed { color: #eead72; }
  .state.delivered { color: var(--accent, #4bc2a1); }
  .state.waiting { opacity: .65; }
  .label { line-height: 1.4; }
  p { margin: 6px 0; }
  [role='alert'] { color: #eead72; }
</style>
