<!-- Topic tabs above the chat of the active project. "All" shows the whole ledger; every topic tab
     shows only the messages it references. "+" creates a custom tab with its own context prompt;
     "Sort history" asks the classifier to label the latest messages of the project. -->
<script>
  import { chatHeader } from '../chat/model.svelte.js';
  import { topicsStore, selectTopicTab, createCustomTopic, deleteTopicById } from './topics.svelte.js';
  import { sortHistory } from './topics.js';
  import { topicLabel } from './topic-helpers.js';
  import { confirmModal } from '../../shared/ui/prompt.svelte.js';

  let formOpen = $state(false);
  let title = $state('');
  let prompt = $state('');
  let saving = $state(false);

  function openForm() { formOpen = true; title = ''; prompt = ''; }
  function closeForm() { formOpen = false; }

  async function save() {
    const name = title.trim();
    if (!name || saving) return;
    saving = true;
    try {
      await createCustomTopic(name, prompt.trim());
      formOpen = false;
    } finally {
      saving = false;
    }
  }

  async function remove(topic) {
    const ok = await confirmModal(`Delete the topic tab "${topicLabel(topic)}"? Chat messages are not deleted.`, { title: 'Delete topic tab', okLabel: 'Delete' });
    if (ok) await deleteTopicById(topic.id);
  }

  function onKey(e) {
    if (e.key === 'Escape') closeForm();
    else if (e.key === 'Enter' && e.target?.tagName === 'INPUT') { e.preventDefault(); void save(); }
  }
</script>

{#if chatHeader.active}
  <div id="topic-tabs" role="tablist" aria-label="Topics">
    <div class="tt-strip">
      <button class="tt-tab" class:active={topicsStore.active === 'all'} role="tab"
              aria-selected={topicsStore.active === 'all'} onclick={() => selectTopicTab('all')}>All</button>
      {#each topicsStore.topics as topic (topic.id)}
        <span class="tt-item" class:active={topicsStore.active === topic.id}>
          <button class="tt-tab" class:active={topicsStore.active === topic.id} role="tab"
                  aria-selected={topicsStore.active === topic.id}
                  title={topic.prompt ? `${topic.title}\n${topic.prompt}` : topic.title}
                  onclick={() => selectTopicTab(topic.id)}>
            {#if topic.kind === 'custom'}<span class="i-lucide-bookmark tt-ico" aria-hidden="true"></span>{/if}
            <span class="tt-name">{topicLabel(topic)}</span>
            <span class="tt-count">{topic.refs.length}</span>
          </button>
          <button class="tt-x" title="Delete topic tab" aria-label="Delete topic tab" onclick={() => remove(topic)}>
            <span class="i-lucide-x"></span>
          </button>
        </span>
      {/each}
    </div>
    <button class="tt-act" title="New topic tab" aria-label="New topic tab" onclick={openForm}>
      <span class="i-lucide-plus"></span>
    </button>
    <button class="tt-act" title="Sort history into topics" aria-label="Sort history into topics"
            disabled={topicsStore.busy} onclick={() => sortHistory()}>
      <span class={topicsStore.busy ? 'i-lucide-loader-circle spin' : 'i-lucide-list-filter'}></span>
    </button>
  </div>
  {#if topicsStore.error}
    <div class="tt-error" title={topicsStore.error}>Topics: {topicsStore.error}</div>
  {/if}
  {#if formOpen}
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div class="tt-form" onkeydown={onKey}>
      <input class="tt-input" placeholder="Tab title" bind:value={title} maxlength="120" />
      <textarea class="tt-input" rows="2" placeholder="Context prompt: what belongs in this tab?" bind:value={prompt}></textarea>
      <div class="tt-form-btns">
        <button class="tt-save" disabled={!title.trim() || saving} onclick={save}>Save</button>
        <button class="tt-cancel" onclick={closeForm}>Cancel</button>
      </div>
    </div>
  {/if}
{/if}

<style>
  #topic-tabs {
    display: flex; align-items: center; gap: 4px; height: 28px; flex: none;
    padding: 0 10px; border-bottom: 1px solid var(--line); background: var(--panel);
  }
  .tt-strip { flex: 1; min-width: 0; display: flex; align-items: center; gap: 2px; overflow-x: auto; scrollbar-width: none; }
  .tt-strip::-webkit-scrollbar { display: none; }
  .tt-item { display: inline-flex; align-items: center; flex: none; border-radius: var(--radius-sm); }
  .tt-item:hover .tt-x, .tt-item.active .tt-x { opacity: 1; }
  .tt-tab {
    display: inline-flex; align-items: center; gap: 5px; height: 22px; padding: 0 8px; flex: none;
    font: inherit; font-size: 12px; font-weight: 500; color: var(--ink-3); white-space: nowrap;
    background: transparent; border: 1px solid transparent; border-radius: var(--radius-sm); cursor: pointer;
    transition: color .14s, background .14s, border-color .14s;
  }
  .tt-item .tt-tab { padding-right: 4px; }
  .tt-tab:hover { color: var(--ink); background: var(--panel-2); }
  .tt-tab.active { color: var(--accent); background: var(--accent-soft); border-color: var(--accent-line); }
  .tt-name { max-width: 180px; overflow: hidden; text-overflow: ellipsis; }
  .tt-ico { width: 12px; height: 12px; }
  .tt-count { font-family: var(--mono); font-size: 10px; color: var(--ink-3); }
  .tt-x {
    display: inline-flex; align-items: center; justify-content: center; width: 16px; height: 16px; padding: 0;
    color: var(--ink-3); background: transparent; border: 0; border-radius: var(--radius-sm); cursor: pointer; opacity: 0;
  }
  .tt-x:hover { color: var(--del); background: var(--del-bg); }
  .tt-x span { width: 11px; height: 11px; }
  .tt-act {
    display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 22px; padding: 0; flex: none;
    color: var(--ink-2); background: transparent; border: 1px solid transparent; border-radius: var(--radius-sm); cursor: pointer;
  }
  .tt-act:hover:not(:disabled) { color: var(--ink); background: var(--panel-2); border-color: var(--line); }
  .tt-act:disabled { cursor: progress; color: var(--ink-3); }
  .tt-act span { width: 14px; height: 14px; }
  .tt-error { padding: 3px 12px; font-size: 11px; color: var(--del); background: var(--panel); border-bottom: 1px solid var(--line); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .tt-form { display: flex; flex-direction: column; gap: 6px; padding: 8px 12px; background: var(--panel); border-bottom: 1px solid var(--line); }
  .tt-input {
    font: inherit; font-size: 12.5px; color: var(--ink); background: var(--panel-2);
    border: 1px solid var(--line-strong); border-radius: var(--radius-sm); padding: 5px 8px; resize: vertical; outline: none;
  }
  .tt-input:focus { border-color: var(--accent-line); }
  .tt-form-btns { display: flex; gap: 6px; }
  .tt-save, .tt-cancel {
    height: 24px; padding: 0 12px; font: inherit; font-size: 12px; font-weight: 600; cursor: pointer;
    border-radius: var(--radius-sm); border: 1px solid var(--line-strong); color: var(--ink-2); background: transparent;
  }
  .tt-save { color: var(--accent-ink); background: var(--accent); border-color: transparent; }
  .tt-save:disabled { opacity: .5; cursor: default; }
  .tt-cancel:hover { background: var(--panel-2); color: var(--ink); }
</style>
