<!-- Recommendation to compact the context at ~400k tokens. This is the "cheapness line":
     above 200k each request is expensive and Sonnet/Haiku are unavailable (200k window). Reactive to ctxGauge. -->
<script>
  import { ctxGauge } from './model.svelte.js';

  let { onCompact = () => {} } = $props();

  const THRESHOLD = 400_000; // same as the Claude auto-compact window (sessions.js)
  let dismissedUntil = $state(0);

  const used = $derived(ctxGauge.used || 0);
  const visible = $derived(ctxGauge.visible && used >= THRESHOLD && used >= dismissedUntil);
  const k = (n) => `${Math.round(n / 1000)}k`;

  function dismiss() { dismissedUntil = used + 100_000; } // do not remind again until +100k
  function compact() { dismissedUntil = used + 100_000; onCompact(); }
</script>

{#if visible}
  <div id="ctx-nudge">
    <span class="cn-ico">⚠</span>
    <span class="cn-msg">
      Context is large (<b>{k(used)}</b> tokens) — every request resends it all.
      Compacting cuts cost and keeps Sonnet/Haiku usable (200k cap).
    </span>
    <button class="cn-go" onclick={compact}>⇲ Compact</button>
    <button class="cn-x" title="Dismiss" onclick={dismiss}>✕</button>
  </div>
{/if}
