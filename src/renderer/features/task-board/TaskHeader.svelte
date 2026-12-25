<!-- State of the open task. It stays above the task conversation. -->
<script>
  import { boardStore, openTask, closeTask, updateTask, removeTask, savePrompt, removePrompt, taskLabel } from './task-board.svelte.js';
  import { renderMarkdown } from '../chat/render.js';
  import { send } from '../composer/composer.js';
  import { confirmModal } from '../../shared/ui/prompt.svelte.js';
  import { openEditor } from '../../shared/ui/editor.svelte.js';
  import TaskSteps from './TaskSteps.svelte';

  const task = $derived(openTask());
  const lastStep = $derived(!!task && task.step >= task.steps.length - 1);
  // The summary is open until the task has its own conversation.
  let picked = $state({ id: '', open: false });
  const detailsOpen = $derived(!!task && (picked.id === task.id ? picked.open : !task.messageCount));

  const change = (patch) => updateTask(task.id, patch);

  function editPrompt(item) {
    openEditor({
      title: item ? 'Edit prompt' : 'New prompt',
      entity: item && { name: item.label, body: item.prompt },
      namePlaceholder: 'Button name (e.g. Message to Anna)',
      bodyPlaceholder: 'What the agent must do in the open task',
      bodyRows: 6,
      onSave: ({ name, body }) => savePrompt({ id: item?.id, label: name, prompt: body }),
      onDelete: () => removePrompt(item.id),
    });
  }

  function markdown(node, text) {
    renderMarkdown(node, text);
    return { update: (next) => renderMarkdown(node, next) };
  }

  async function remove() {
    const { id } = task;
    const ok = await confirmModal(
      `Remove ${taskLabel(task)}? Its card and conversation are deleted from the board. The ticket in the tracker does not change.`,
      { title: 'Remove task', okLabel: 'Remove' },
    );
    if (ok) await removeTask(id);
  }
</script>

{#if task}
  <section class="th" aria-label="Task">
    <div class="th-top">
      <button class="th-btn icon" title="Back to the project chat" aria-label="Back to the project chat" onclick={closeTask}>
        <span class="i-lucide-arrow-left"></span>
      </button>
      {#if task.key}
        {#if task.url}<a class="th-key" href={task.url} target="_blank" rel="noreferrer">{task.key}</a>
        {:else}<span class="th-key">{task.key}</span>{/if}
      {/if}
      <h2 class="th-title" title={task.title}>{task.title}</h2>
      {#if task.state === 'done'}
        <button class="th-btn" onclick={() => change({ state: 'active' })}>Reopen</button>
      {:else}
        {#if task.step > 0}
          <button class="th-btn" onclick={() => change({ step: task.step - 1 })}>Previous</button>
        {/if}
        {#if !lastStep}
          <button class="th-btn primary" onclick={() => change({ step: task.step + 1, state: 'active' })}>Next step</button>
        {/if}
        <button class="th-btn" class:primary={lastStep} onclick={() => change({ state: 'done' })}>Done</button>
        <button class="th-btn" class:on={task.state === 'waiting'}
                onclick={() => change({ state: task.state === 'waiting' ? 'active' : 'waiting' })}>Waiting</button>
        <button class="th-btn icon" class:on={task.pinned} title={task.pinned ? 'Unpin' : 'Pin'} aria-label={task.pinned ? 'Unpin' : 'Pin'}
                onclick={() => change({ pinned: !task.pinned })}><span class="i-lucide-pin"></span></button>
      {/if}
      <button class="th-btn icon" title="Remove from board" aria-label="Remove from board" onclick={remove}>
        <span class="i-lucide-trash-2"></span>
      </button>
    </div>
    <TaskSteps {task} labels />
    {#if task.state !== 'done'}
      <div class="th-actions" role="group" aria-label="Actions">
        {#each task.actions || [] as action}
          <button class="th-btn" title={action.prompt} onclick={() => send(action.prompt, { inTask: true })}>{action.label}</button>
        {/each}
        {#each boardStore.prompts as item (item.id)}
          <span class="th-own">
            <button class="th-btn" title={item.prompt} onclick={() => send(item.prompt, { inTask: true })}>{item.label}</button>
            <button class="th-btn icon" title="Edit prompt" aria-label={`Edit prompt ${item.label}`} onclick={() => editPrompt(item)}>
              <span class="i-lucide-pencil"></span>
            </button>
          </span>
        {/each}
        <button class="th-btn add" onclick={() => editPrompt(null)}><span class="i-lucide-plus"></span>Prompt</button>
      </div>
    {/if}
    {#if boardStore.error}<div class="th-error">{boardStore.error}</div>{/if}
    {#if task.summary}
      <button class="th-more" aria-expanded={detailsOpen} onclick={() => { picked = { id: task.id, open: !detailsOpen }; }}>
        Known so far <span class={detailsOpen ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'}></span>
      </button>
      {#if detailsOpen}
        <div class="msg assistant th-summary"><div class="prose" use:markdown={task.summary}></div></div>
      {/if}
    {/if}
  </section>
{/if}

<style>
  .th { flex: none; display: flex; flex-direction: column; gap: 12px; padding: 12px 18px; background: var(--panel); border-bottom: 1px solid var(--line); }
  .th-top { display: flex; align-items: center; gap: 8px; min-width: 0; }
  .th-key { flex: none; font-family: var(--mono); font-size: 12px; color: var(--accent); text-decoration: none; }
  a.th-key:hover { text-decoration: underline; }
  .th-title { flex: 1; min-width: 0; margin: 0; font-size: 15px; font-weight: 600; color: var(--ink); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .th-btn {
    display: inline-flex; align-items: center; justify-content: center; flex: none; height: 28px; padding: 0 12px;
    font: inherit; font-size: 12.5px; font-weight: 600; color: var(--ink-2); cursor: pointer;
    background: var(--panel-2); border: 1px solid var(--line); border-radius: var(--radius-sm);
  }
  .th-btn:hover { color: var(--ink); border-color: var(--line-strong); }
  .th-btn.icon { width: 28px; padding: 0; }
  .th-btn.icon span { width: 14px; height: 14px; }
  .th-btn.on { color: var(--accent); background: var(--accent-soft); border-color: var(--accent-line); }
  .th-btn.primary { color: var(--accent-ink); background: var(--accent); border-color: transparent; }
  .th-actions { display: flex; flex-wrap: wrap; gap: 6px; }
  .th-own { display: inline-flex; }
  .th-own .th-btn:first-child { border-radius: var(--radius-sm) 0 0 var(--radius-sm); }
  .th-own .th-btn.icon { width: 26px; margin-left: -1px; color: var(--ink-3); border-radius: 0 var(--radius-sm) var(--radius-sm) 0; }
  .th-own .th-btn.icon span { width: 12px; height: 12px; }
  .th-btn.add { gap: 5px; color: var(--ink-3); background: none; border-style: dashed; }
  .th-btn.add span { width: 12px; height: 12px; }
  .th-more { display: inline-flex; align-items: center; gap: 5px; align-self: flex-start; padding: 0; font: inherit; font-size: 12px; color: var(--ink-3); background: none; border: 0; cursor: pointer; }
  .th-more:hover { color: var(--ink); }
  .th-more span { width: 12px; height: 12px; }
  .th-summary { max-height: 28vh; margin: 0; overflow-y: auto; }
  .th-error { font-size: 12px; color: var(--del); }
</style>
