<!-- Compact context status. Keeps #ctx-gauge for positioning/close logic. -->
<script>
  import { ctxGauge } from './model.svelte.js';
  import { fmtTok } from '../../lib/format.js';

  let { onOpen = () => {} } = $props();

  const hasWindow = $derived(Number(ctxGauge.win || 0) > 1000);
  const rawRatio = $derived(hasWindow ? (ctxGauge.used || 0) / ctxGauge.win : 0);
  const ratio = $derived(Math.max(0, Math.min(100, rawRatio * 100)));
  const pct = $derived(hasWindow ? Math.round(Math.max(0, rawRatio) * 100) : 0);
  const overWindow = $derived(hasWindow && pct > 100);
  const level = $derived(!hasWindow ? 'unknown' : pct >= 90 ? 'crit' : pct >= 70 ? 'warn' : 'ok');
  const status = $derived(!ctxGauge.used
    ? 'No usage'
    : !hasWindow
      ? 'Measured'
      : overWindow
        ? 'Over window'
        : pct >= 90
          ? 'Critical'
          : pct >= 70
            ? 'High'
            : 'Healthy');
  const primary = $derived(ctxGauge.used ? fmtTok(ctxGauge.used) : 'No data');
  const secondary = $derived(ctxGauge.used
    ? (hasWindow ? `${overWindow ? '>100' : pct}%` : 'window unknown')
    : 'after first reply');
  const title = $derived(ctxGauge.used
    ? (hasWindow
      ? `Current request context: ${fmtTok(ctxGauge.used)} / ${fmtTok(ctxGauge.win)} tokens (${pct}%)`
      : `Current request context: ${fmtTok(ctxGauge.used)} tokens\nWindow unknown`)
      + `${ctxGauge.model ? `\nModel: ${ctxGauge.model}` : ''}\nClick for breakdown`
    : 'Context usage appears after the first measured response');
</script>

<button
  id="ctx-gauge"
  type="button"
  class="ctx-chip {level}"
  {title}
  aria-label={title}
  hidden={!ctxGauge.visible}
  onclick={(e) => { e.stopPropagation(); onOpen(); }}
>
  <span class="ctx-chip-ico i-lucide-database" aria-hidden="true"></span>
  <span class="ctx-chip-used">{primary}</span>
  <span class="ctx-chip-bar" aria-hidden="true"><i style="width:{ratio}%"></i></span>
  <span id="ctx-pct" class="ctx-chip-pct">{secondary}</span>
</button>
