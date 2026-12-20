<!-- Projects sidebar. Renders straight into <ul id="project-list"> (emits <li data-pid>,
     which projectAnchor/promptMenu rely on as a DOM anchor). projects.js fills projectsStore
     with enriched items. Inline rename is driven by projectsStore.renamingId (no DOM surgery).
     Styling is scoped here on the redesign tokens (ds.css) — no more legacy #project-list rules.
     props: onSelect(id), onContextMenu(e,id), onRenameStart(id), onRenameCommit(id,val,save). -->
<script>
  import { projectsStore } from './model.svelte.js';
  let {
    onSelect = () => {}, onContextMenu = () => {},
    onRenameStart = () => {}, onRenameCommit = () => {},
  } = $props();

  let renameVal = $state('');
  let lastRenaming = null;
  // On rename start, seed the input with the current name (once per id change).
  $effect(() => {
    const id = projectsStore.renamingId;
    if (id === lastRenaming) return;
    lastRenaming = id;
    if (id) {
      const it = projectsStore.list.find((x) => x.id === id);
      renameVal = it ? it.name : '';
    }
  });

  function focusSelect(node) { node.focus(); node.select(); }
  const cls = (it) =>
    `${it.id === projectsStore.activeId ? 'active ' : ''}${it.worktree ? 'worktree ' : ''}${it.busy ? 'busy' : it.running ? 'running' : ''}`;
  const dotTitle = (it) => (it.busy ? 'Agent is working' : it.running ? 'Session running' : 'Session not started');
  const reviewTitle = (it) => {
    const review = it.startupStatus?.review;
    if (!review?.openReviews) return '';
    const refs = (review.items || []).map((item) => [item.label, item.num].filter(Boolean).join(' ')).join(', ');
    const activity = review.newComments
      ? `${review.newComments} new review comment${review.newComments === 1 ? '' : 's'}`
      : 'No new review comments';
    return `${refs || `${review.openReviews} open review${review.openReviews === 1 ? '' : 's'}`} · ${activity}`;
  };
  const syncTitle = (it) => {
    if (it.startupStatus?.phase === 'pending') return 'Background Git sync queued';
    if (it.startupStatus?.phase === 'scanning') return 'Updating Git and checking reviews in the background';
    if (it.startupStatus?.phase === 'resolving') {
      const checkout = it.startupStatus?.git?.checkouts?.[0];
      const count = checkout?.conflicts?.length || 0;
      return `Resolving ${count || ''} rebase conflict${count === 1 ? '' : 's'} with the project agent`.replace('  ', ' ');
    }
    const git = it.startupStatus?.git;
    if (!git) return 'Branch update has not started';
    if (git.status === 'deferred') return 'Fetch completed; automatic rebase skipped because an agent started in this checkout';
    const blocked = (git.checkouts || []).find((item) => item.status === 'blocked' || item.status === 'conflict' || item.status === 'error');
    if (!blocked) return 'Branch update completed';
    if (blocked.reason === 'dirty') return 'Branch update skipped: uncommitted changes';
    if (blocked.reason === 'rebase-in-progress') return 'Branch update skipped: rebase already in progress';
    return blocked.error || 'Branch update needs attention';
  };
  const taskTitle = (it) => {
    const task = it.task;
    if (task?.phase !== 'ready') return task?.refreshError || 'Task metadata is not available';
    return [
      `${String(task.provider || 'task').toUpperCase()} ${task.key || ''}`.trim(),
      task.title,
      `${task.priorityLabel || `P${task.priorityRank ?? 4}`} · ${task.status || 'Unknown status'}`,
      task.refreshError ? `Refresh failed: ${task.refreshError}` : '',
    ].filter(Boolean).join('\n');
  };
  const priorityCode = (task) => `P${Number.isInteger(task?.priorityRank) ? task.priorityRank : 4}`;
  const openTask = (event, task) => {
    event.stopPropagation();
    if (task?.url) globalThis.deck?.openExternal(task.url);
  };
</script>

{#each projectsStore.list as it (it.id)}
  <!-- svelte-ignore a11y_click_events_have_key_events -->
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <li data-pid={it.id} class={cls(it)}
      onclick={() => onSelect(it.id)}
      oncontextmenu={(e) => { e.preventDefault(); onContextMenu(e, it.id); }}>
    <span class="dot" title={dotTitle(it)}></span>
    {#if it.worktree}
      <span class="wt-icon i-lucide-git-branch" title={it.parentName ? `worktree of ${it.parentName}` : 'worktree'}></span>
    {/if}
    {#if projectsStore.renamingId === it.id}
      <!-- svelte-ignore a11y_autofocus -->
      <input class="rename-input" bind:value={renameVal} use:focusSelect
             onclick={(e) => e.stopPropagation()}
             onblur={() => onRenameCommit(it.id, renameVal, true)}
             onkeydown={(e) => {
               if (e.key === 'Enter') { e.preventDefault(); onRenameCommit(it.id, renameVal, true); }
               else if (e.key === 'Escape') { e.preventDefault(); onRenameCommit(it.id, renameVal, false); }
             }} />
    {:else}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <span class="name"
            title={it.worktree ? `${it.dir}\n(worktree of ${it.parentName || '?'})` : it.dir}
            ondblclick={(e) => { e.stopPropagation(); onRenameStart(it.id); }}>{it.name}</span>
    {/if}
    {#if it.pending > 0 && it.id !== projectsStore.activeId}
      <span class="need-input" title="Waiting for your answer / permission"><span class="i-lucide-circle-help"></span>{it.pending}</span>
    {/if}
    {#if it.queued > 0}
      <span class="queue-count" title={`${it.queued} queued message${it.queued === 1 ? '' : 's'}`}><span class="i-lucide-list-ordered"></span>{it.queued}</span>
    {/if}
    {#if it.activeTasks > 0}
      <span class="task-run" title={`${it.activeTasks} background task${it.activeTasks === 1 ? '' : 's'} running`}><span class="i-lucide-settings"></span>{it.activeTasks}</span>
    {/if}
    {#if it.worktree && it.task?.phase === 'ready' && it.task.linked}
      <button
        type="button"
        class={`task-priority priority-${it.task.priorityRank ?? 4} status-${it.task.statusCategory || 'unknown'}`}
        title={taskTitle(it)}
        disabled={!it.task.url}
        onclick={(event) => openTask(event, it.task)}>{priorityCode(it.task)}</button>
    {/if}
    {#if it.startupStatus?.review?.openReviews > 0}
      <span class:new={it.startupStatus.review.newComments > 0} class="review-activity" title={reviewTitle(it)}>
        <span class={it.startupStatus.review.newComments > 0 ? 'i-lucide-message-square' : 'i-lucide-git-pull-request'}></span>
        {#if it.startupStatus.review.newComments > 0}<b>{it.startupStatus.review.newComments}</b>{/if}
      </span>
    {/if}
    {#if it.startupStatus?.monitor?.failures?.length}
      <button type="button" class="pipeline-failure startup-sync warning i-lucide-circle-x"
        aria-label="Open failed pipeline"
        title={it.startupStatus.monitor.failures.map((p) => `${p.branch}: ${p.title} failed`).join('\n')}
        onclick={(event) => openTask(event, it.startupStatus.monitor.failures[0])}></button>
    {/if}
    {#if it.startupStatus?.monitor?.errors?.length}
      <span class="startup-sync warning i-lucide-cloud-off" title={`Monitoring incomplete: ${it.startupStatus.monitor.errors.join('; ')}`}></span>
    {/if}
    {#if ['pending', 'scanning'].includes(it.startupStatus?.phase)}
      <span class="startup-sync scanning i-lucide-refresh-cw" title={syncTitle(it)}></span>
    {:else if it.startupStatus?.phase === 'resolving'}
      <span class="startup-sync resolving i-lucide-wand-sparkles" title={syncTitle(it)}></span>
    {:else if ['blocked', 'error'].includes(it.startupStatus?.git?.status)}
      <span class="startup-sync warning i-lucide-triangle-alert" title={syncTitle(it)}></span>
    {:else if it.startupStatus?.git?.status === 'deferred'}
      <span class="startup-sync i-lucide-info" title={syncTitle(it)}></span>
    {/if}
    {#if it.pinned}<span class="pin i-lucide-pin"></span>{/if}
  </li>
{/each}

<style>
  .pipeline-failure { border: 0; padding: 0; cursor: pointer; width: 14px; height: 14px; flex-shrink: 0; }
  li {
    display: flex; align-items: center; gap: 9px;
    height: 32px; padding: 0 10px;
    border-radius: var(--radius-sm);
    color: var(--ink-2);
    cursor: pointer; user-select: none;
    transition: background .12s, color .12s;
  }
  li:hover { background: var(--panel-2); color: var(--ink); }
  li.active {
    background: var(--accent-soft); color: var(--ink);
    box-shadow: inset 0 0 0 1px var(--accent-line);
  }

  /* Status dot: idle (muted) · running (accent) · busy (accent, pulsing). */
  .dot {
    width: 7px; height: 7px; border-radius: 50%;
    background: var(--ink-3); flex: none;
    transition: background .12s;
  }
  li.running .dot { background: var(--accent); }
  li.busy .dot { background: var(--accent); animation: pulse 1.2s infinite; }

  .name {
    flex: 1; min-width: 0;
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    font-size: 13.5px;
  }
  li.active .name { font-weight: 500; }

  /* Worktree rows: indented under the parent with a subtle guide line. */
  li.worktree { margin-left: 9px; padding-left: 11px; border-left: 1px solid var(--line); }
  li.worktree .name { font-size: 13px; }
  .wt-icon { flex: none; width: 13px; height: 13px; color: var(--ink-3); }

  /* "Needs your input" pill. */
  .need-input {
    flex: none; display: inline-flex; align-items: center; gap: 3px;
    font-size: 11px; font-weight: 600; line-height: 1;
    color: var(--accent-ink); background: var(--accent);
    border-radius: 999px; padding: 2px 6px;
    animation: pulse 1.4s infinite;
  }
  .need-input :global(.i-lucide-circle-help) { width: 11px; height: 11px; }

  .queue-count {
    flex: none; display: inline-flex; align-items: center; gap: 3px;
    height: 19px; padding: 0 5px; border-radius: var(--radius-sm);
    color: var(--ink-2); background: var(--panel-3);
    font-family: var(--mono); font-size: 10.5px;
  }
  .queue-count :global(.i-lucide-list-ordered) { width: 11px; height: 11px; }

  /* Background-tasks counter. */
  .task-run {
    flex: none; display: inline-flex; align-items: center; gap: 3px;
    font-size: 11px; font-weight: 600; color: var(--accent);
    font-variant-numeric: tabular-nums;
  }
  .task-run :global(.i-lucide-settings) { width: 12px; height: 12px; }

  .task-priority {
    flex: none; min-width: 24px; height: 18px; padding: 0 4px;
    display: inline-flex; align-items: center; justify-content: center;
    border: 1px solid var(--line); border-radius: 3px;
    font-family: var(--mono); font-size: 9.5px; font-weight: 700; line-height: 1;
    letter-spacing: 0; cursor: pointer;
  }
  .task-priority:disabled { cursor: default; opacity: 1; }
  .task-priority.priority-0 { color: #ffb4ae; border-color: #8e3d3d; background: #3b2022; }
  .task-priority.priority-1 { color: #ffd08a; border-color: #805d27; background: #352817; }
  .task-priority.priority-2 { color: #8ed8ff; border-color: #326c86; background: #172d38; }
  .task-priority.priority-3 { color: var(--ink-2); border-color: var(--line-strong, var(--line)); background: var(--panel-3); }
  .task-priority.priority-4 { color: var(--ink-3); background: transparent; }
  .task-priority.status-done,
  .task-priority.status-canceled { opacity: .55; }

  .review-activity {
    flex: none; width: 18px; height: 18px;
    display: inline-flex; align-items: center; justify-content: center; gap: 2px;
    color: var(--ink-3);
  }
  .review-activity :global(.i-lucide-git-pull-request),
  .review-activity :global(.i-lucide-message-square) { width: 13px; height: 13px; }
  .review-activity.new {
    width: auto; min-width: 18px; padding: 0 4px;
    border-radius: var(--radius-sm);
    color: var(--accent-ink); background: var(--accent);
  }
  .review-activity b { font-family: var(--mono); font-size: 10px; line-height: 1; }

  .startup-sync { flex: none; width: 12px; height: 12px; }
  .startup-sync.scanning { color: var(--ink-3); animation: spin .9s linear infinite; }
  .startup-sync.resolving { color: var(--accent); animation: resolve-pulse 1.2s ease-in-out infinite; }
  .startup-sync.warning { color: var(--warning, #d6a84b); }

  .pin { flex: none; width: 12px; height: 12px; color: var(--ink-3); }

  .rename-input {
    flex: 1; min-width: 0;
    background: var(--bg-sunken); color: var(--ink);
    border: 1px solid var(--accent); border-radius: var(--radius-sm);
    padding: 2px 6px; font: inherit; font-size: 13.5px;
    outline: none;
  }

  @keyframes spin { to { transform: rotate(360deg); } }
  @keyframes resolve-pulse { 50% { opacity: .45; } }
</style>
