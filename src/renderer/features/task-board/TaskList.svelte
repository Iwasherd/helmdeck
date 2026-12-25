<!-- Tasks tab of the side panel: every task of the active project, grouped by state. -->
<script>
  import { boardStore, showTask, taskProgress } from './task-board.svelte.js';
  import { thinking } from '../chat/model.svelte.js';
  import TaskSteps from './TaskSteps.svelte';

  let { onAsk = () => {} } = $props(); // asks the agent to collect the tasks

  const groups = $derived([
    { title: 'In progress', tasks: boardStore.tasks.filter((task) => task.state === 'active') },
    { title: 'Waiting for others', tasks: boardStore.tasks.filter((task) => task.state === 'waiting') },
    { title: 'Done', tasks: boardStore.tasks.filter((task) => task.state === 'done') },
  ].filter((group) => group.tasks.length));
</script>

<div class="tb-list">
  {#if boardStore.error}<div class="tb-error">{boardStore.error}</div>{/if}
  {#if !boardStore.tasks.length}
    <div class="tb-empty">
      <strong>No tasks yet</strong>
      <span>Ask the agent what you have to do. It puts the tasks here, and they stay until you close them.</span>
      <button class="btn-primary" disabled={!boardStore.projectId} onclick={onAsk}>Ask the agent</button>
    </div>
  {/if}
  {#each groups as group (group.title)}
    <div class="tb-group"><span>{group.title}</span><span>{group.tasks.length}</span></div>
    {#each group.tasks as task (task.id)}
      <button class="tb-card" class:active={task.id === boardStore.openId} class:done={task.state === 'done'}
              title={task.title} onclick={() => showTask(task.id)}>
        <span class="tb-head">
          <span class="tb-key">{task.key}</span>
          {#if thinking.busy && boardStore.currentTaskId === task.id}
            <span class="i-lucide-loader-circle spin tb-ico" title="Agent is working"></span>
          {/if}
          {#if task.pinned}<span class="i-lucide-pin tb-ico" title="Pinned"></span>{/if}
        </span>
        <span class="tb-title">{task.title}</span>
        <TaskSteps {task} />
        <span class="tb-step">{taskProgress(task)}</span>
      </button>
    {/each}
  {/each}
</div>

<style>
  .tb-list { flex: 1; min-height: 0; overflow-y: auto; padding: 4px 8px 12px; }
  .tb-group { display: flex; justify-content: space-between; padding: 12px 6px 6px; font-size: 12px; color: var(--ink-3); }
  .tb-card {
    display: flex; flex-direction: column; gap: 5px; width: 100%; margin-bottom: 6px; padding: 10px 11px;
    font: inherit; text-align: left; color: var(--ink); cursor: pointer;
    background: var(--panel-2); border: 1px solid transparent; border-radius: var(--radius-sm);
    transition: background .14s, border-color .14s;
  }
  .tb-card:hover { border-color: var(--line-strong); }
  .tb-card.active { background: var(--accent-soft); border-color: var(--accent-line); }
  .tb-head { display: flex; align-items: center; gap: 6px; }
  .tb-head:not(:has(.tb-key:not(:empty), .tb-ico)) { display: none; }
  .tb-key { flex: 1; font-family: var(--mono); font-size: 11px; color: var(--accent); }
  .tb-ico { width: 12px; height: 12px; color: var(--accent); }
  .tb-title { font-size: 13px; font-weight: 600; line-height: 1.35; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; }
  .tb-card.done .tb-title { color: var(--ink-3); }
  .tb-step { font-size: 11.5px; color: var(--ink-3); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .tb-empty { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 36px 14px; font-size: 12.5px; text-align: center; color: var(--ink-3); }
  .tb-empty strong { font-size: 14px; color: var(--ink); }
  .tb-error { margin: 6px 0; padding: 7px 9px; font-size: 12px; color: var(--del); background: var(--del-bg); border-radius: var(--radius-sm); }
</style>
