<!-- Background tasks panel. Clicking a row expands details + loads output from outputFile;
     active tasks can be cancelled. Semantic task-* classes are kept (tests/styles).
     props: onStop(id), loadOutput(path)->Promise<string>. -->
<script>
  import { tasksStore } from './model.svelte.js';
  import { TASK_ACTIVE } from './tasks.js';

  let { onStop = () => {}, loadOutput = async () => '' } = $props();

  let expanded = $state(null);     // id of the expanded task
  let output = $state({});         // id -> output text

  async function toggle(t) {
    if (expanded === t.id) { expanded = null; return; }
    expanded = t.id;
    if (t.outputFile && output[t.id] === undefined) {
      output = { ...output, [t.id]: '… loading' };
      let txt = '';
      try { txt = await loadOutput(t.outputFile); } catch { txt = '(failed to read output)'; }
      output = { ...output, [t.id]: txt || '(empty)' };
    }
  }
  const titleOf = (t) => t.command || t.description || t.type || 'task';
</script>

<ul id="tasks-list">
  {#if !tasksStore.list.length}
    <li class="task-empty">No background tasks</li>
  {:else}
    {#each tasksStore.list as t (t.id)}
      <!-- svelte-ignore a11y_click_events_have_key_events -->
      <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
      <li class="task-row" class:expanded={expanded === t.id} onclick={() => toggle(t)}>
        <span class="task-dot {TASK_ACTIVE.has(t.status) ? 'run' : t.status}"></span>
        <div class="task-info">
          <div class="task-title">{titleOf(t)}</div>
          <div class="task-meta">{t.type} · {t.status}</div>
        </div>
        {#if TASK_ACTIVE.has(t.status)}
          <button class="task-stop" title="Cancel task"
                  onclick={(e) => { e.stopPropagation(); onStop(t.id); }}><span class="i-lucide-square"></span></button>
        {/if}
      </li>
      {#if expanded === t.id}
        <li class="task-detail">
          {#if t.command}<div class="td-row"><span class="td-k">cmd</span><code>{t.command}</code></div>{/if}
          {#if t.description}<div class="td-row"><span class="td-k">about</span><span>{t.description}</span></div>{/if}
          <div class="td-row"><span class="td-k">status</span><span>{t.status}</span></div>
          {#if t.outputFile}
            <pre class="task-output">{output[t.id] ?? ''}</pre>
          {:else}
            <div class="task-none">No output captured yet.</div>
          {/if}
        </li>
      {/if}
    {/each}
  {/if}
</ul>
