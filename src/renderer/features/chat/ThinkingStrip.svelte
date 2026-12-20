<!-- "Agent is working" indicator (Stage C). The word depends on the kind of activity and rotates
     every 10s, seconds tick every 1s. Keeps ids/classes for the global CSS.
     onStop is passed in from app.js (interrupt). -->
<script>
  import { untrack } from 'svelte';
  import { thinking } from './model.svelte.js';
  import { pickWord } from '../../lib/think-words.js';

  let { onStop = () => {} } = $props();

  const ROTATE_MS = 10_000; // the word rotates at most once every 10s

  let word = $state('Working');
  let elapsed = $state(0);
  let timer = null;
  let lastWordAt = 0; // time of the last word change (ms)

  // The timer lives while busy. The effect restarts ONLY when busy changes
  // (busyStart/activity are read inside tick and not tracked, so frequent
  // activity updates do not change the word every second).
  $effect(() => {
    const busy = thinking.busy;
    if (!busy) { if (timer) { clearInterval(timer); timer = null; } elapsed = 0; return; }
    untrack(() => { word = pickWord(thinking.activity); lastWordAt = Date.now(); });
    const tick = () => {
      const now = Date.now();
      elapsed = thinking.busyStart ? Math.floor((now - thinking.busyStart) / 1000) : 0;
      if (now - lastWordAt >= ROTATE_MS) { word = pickWord(thinking.activity); lastWordAt = now; }
    };
    tick();
    timer = setInterval(tick, 1000);
    return () => { if (timer) { clearInterval(timer); timer = null; } };
  });

  const label = $derived(elapsed >= 1 ? `${word}… ${elapsed}s` : `${word}…`);
</script>

{#if thinking.busy}
  <div id="thinking">
    <span class="think-dots"><i></i><i></i><i></i></span>
    <span class="think-label" id="think-label">{label}</span>
    <button id="think-stop" title="Stop the agent (Esc)" onclick={onStop}>
      <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>
      Stop
    </button>
  </div>
{/if}
