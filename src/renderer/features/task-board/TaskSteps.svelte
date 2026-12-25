<!-- Progress of a task as segments; with `labels` each segment also shows its step name. -->
<script>
  let { task, labels = false } = $props();
  const done = (index) => task.state === 'done' || index < task.step;
</script>

<span class="ts-row" class:labels>
  {#each task.steps as step, index (index)}
    <span class="ts-step" class:done={done(index)} class:current={!done(index) && index === task.step}>
      <span class="ts-bar"></span>
      {#if labels}<span class="ts-name" title={step}>{step}</span>{/if}
    </span>
  {/each}
</span>

<style>
  .ts-row { display: flex; gap: 4px; }
  .ts-row.labels { gap: 8px; }
  .ts-step { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 6px; }
  .ts-bar { height: 4px; border-radius: 4px; background: var(--line-strong); }
  .ts-step.done .ts-bar { background: var(--add); }
  .ts-step.current .ts-bar { background: var(--accent); }
  .ts-name { font-size: 12px; color: var(--ink-3); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .ts-step.current .ts-name { font-weight: 600; color: var(--ink); }
</style>
