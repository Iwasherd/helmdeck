<!-- "Open Project" folder browser. props: isProject(path)->bool, onOpen(dir). -->
<script>
  import Modal from '../../shared/ui/Modal.svelte';
  import Breadcrumb from '../../shared/ui/Breadcrumb.svelte';
  import { openProjectStore } from './model.svelte.js';
  import { navigate, closeOpenProject } from './open-project.js';

  let { isProject = () => false, onOpen = () => {} } = $props();
  let visible = $derived(
    openProjectStore.showHidden
      ? openProjectStore.entries
      : openProjectStore.entries.filter((e) => !e.name.startsWith('.')),
  );
  function open() { const dir = openProjectStore.current; closeOpenProject(); onOpen(dir); }
</script>

<Modal open={openProjectStore.open} title="Open Project" width="max-w-2xl" onClose={closeOpenProject}>
  <div class="op-dialog">
    <section class="op-current" aria-label="Current folder">
      <span class="op-current-icon i-lucide-folder-open"></span>
      <div class="op-current-copy">
        <span class="op-kicker">Current folder</span>
        <span class="op-path" title={openProjectStore.current}>{openProjectStore.current}</span>
      </div>
    </section>

    <div class="op-breadcrumb">
      <Breadcrumb path={openProjectStore.current} onNavigate={navigate} />
    </div>

    <div class="op-head">
      <span>Folders</span>
      <span>{visible.length}</span>
    </div>

    <ul id="od-list" class="op-list">
      {#each visible as e (e.path)}
        <li>
          <button type="button" class="op-row" onclick={() => navigate(e.path)}>
            <span class="op-folder i-lucide-folder"></span>
            <span class="op-name" title={e.name}>{e.name}</span>
            {#if isProject(e.path)}<span class="op-badge">project</span>{/if}
            <span class="op-chevron i-lucide-chevron-right"></span>
          </button>
        </li>
      {:else}
        <li class="op-empty">No folders here.</li>
      {/each}
    </ul>

    <label class="op-toggle">
      <input type="checkbox" bind:checked={openProjectStore.showHidden} />
      <span>show hidden</span>
    </label>
  </div>

  {#snippet actions()}
    <button class="op-action" onclick={closeOpenProject}>Cancel</button>
    <button class="op-action primary" onclick={open}>Open this folder</button>
  {/snippet}
</Modal>

<style>
  .op-dialog {
    display: flex;
    flex-direction: column;
    gap: 12px;
    min-width: 0;
  }

  .op-current {
    display: flex;
    align-items: center;
    gap: 12px;
    min-width: 0;
    padding: 12px;
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    background:
      linear-gradient(180deg, color-mix(in oklab, var(--surface) 72%, transparent), transparent),
      var(--bg-elevated);
  }

  .op-current-icon {
    flex: none;
    width: 32px;
    height: 32px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-md);
    color: var(--accent);
    background: var(--accent-subtle);
  }

  .op-current-copy {
    display: flex;
    flex-direction: column;
    gap: 3px;
    min-width: 0;
  }

  .op-kicker,
  .op-head,
  .op-toggle {
    color: var(--text-muted);
    font-size: 11px;
    font-weight: 650;
    letter-spacing: 0.04em;
    text-transform: uppercase;
  }

  .op-path {
    overflow: hidden;
    color: var(--text);
    font-family: var(--font-mono);
    font-size: 12px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .op-breadcrumb {
    min-width: 0;
    padding: 0 2px;
  }

  .op-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0 2px;
  }

  .op-list {
    display: flex;
    flex-direction: column;
    gap: 3px;
    max-height: 360px;
    min-height: 160px;
    margin: 0;
    padding: 6px;
    overflow-y: auto;
    list-style: none;
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    background: var(--bg-sunken);
  }

  .op-row {
    display: flex;
    align-items: center;
    gap: 9px;
    width: 100%;
    min-width: 0;
    height: 34px;
    padding: 0 9px;
    border: 1px solid transparent;
    border-radius: var(--radius-md);
    background: transparent;
    color: var(--text-dim);
    font: inherit;
    font-size: 13px;
    text-align: left;
    cursor: pointer;
    transition:
      background var(--dur-fast) var(--ease),
      border-color var(--dur-fast) var(--ease),
      color var(--dur-fast) var(--ease);
  }

  .op-row:hover {
    border-color: var(--border);
    background: var(--surface);
    color: var(--text);
  }

  .op-row:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 2px;
  }

  .op-folder {
    flex: none;
    width: 15px;
    height: 15px;
    color: var(--text-muted);
  }

  .op-name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .op-badge {
    flex: none;
    padding: 2px 7px;
    border: 1px solid var(--accent-strong);
    border-radius: 999px;
    color: var(--accent);
    background: var(--accent-subtle);
    font-size: 10px;
    font-weight: 700;
    letter-spacing: 0.02em;
    line-height: 1.3;
    text-transform: uppercase;
  }

  .op-chevron {
    flex: none;
    width: 14px;
    height: 14px;
    color: var(--text-muted);
    opacity: 0;
    transition: opacity var(--dur-fast) var(--ease);
  }

  .op-row:hover .op-chevron {
    opacity: 1;
  }

  .op-empty {
    padding: 18px 12px;
    color: var(--text-muted);
    font-size: 12px;
  }

  .op-toggle {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    width: fit-content;
    cursor: pointer;
    text-transform: none;
    letter-spacing: 0;
  }

  .op-toggle input {
    width: 14px;
    height: 14px;
    margin: 0;
    accent-color: var(--accent);
  }

  .op-action {
    height: 32px;
    padding: 0 12px;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background: var(--surface);
    color: var(--text-dim);
    font: inherit;
    font-size: 12.5px;
    font-weight: 650;
    cursor: pointer;
    transition:
      background var(--dur-fast) var(--ease),
      border-color var(--dur-fast) var(--ease),
      color var(--dur-fast) var(--ease);
  }

  .op-action:hover {
    border-color: var(--border-strong);
    background: var(--surface-hover);
    color: var(--text);
  }

  .op-action.primary {
    border-color: color-mix(in oklab, var(--accent) 58%, transparent);
    background: var(--accent);
    color: var(--accent-contrast);
  }

  .op-action.primary:hover {
    border-color: var(--accent-hover);
    background: var(--accent-hover);
    color: var(--accent-contrast);
  }
</style>
