<!-- Knowledge base manager body (Stage F): list + entry form. The top bar (search,
     collection, Clusters/Warm/Build/New/Close) and the cluster modal stay in app.js.
     Rendered directly into #kb-body, so it provides #kb-list and #kb-detail as sibling
     elements (the #kb-body flex layout is preserved). The kb-* classes are for the global CSS.
     props: onSelect(id), onSave(entry)->Promise, onPatch(id), onDelete(id). -->
<script>
  import { kbStore } from './model.svelte.js';
  let { onSelect = () => {}, onSave = async () => {}, onPatch = () => {}, onDelete = () => {} } = $props();

  const blank = () => ({ id: null, title: '', scope: 'project', type: 'note', tags: '', body: '' });
  let form = $state(blank());
  let savedMsg = $state('');
  let titleEl = $state(null);
  let lastKey = null;

  // Re-initialize the form only when the selected entry CHANGES (by id), not on every
  // input (typing changes form, not kbStore.editing, so the effect does not loop).
  $effect(() => {
    const e = kbStore.editing;
    const key = e ? (e.id || '__new__') : '__none__';
    if (key === lastKey) return;
    lastKey = key;
    savedMsg = '';
    form = e
      ? { id: e.id || null, title: e.title || '', scope: e.scope || 'project', type: e.type || 'note', tags: (e.tags || []).join(', '), body: e.body || '' }
      : blank();
    if (e && !e.id) setTimeout(() => titleEl?.focus(), 30); // new entry -> focus the title
  });

  async function save() {
    const entry = {
      id: form.id || undefined,
      title: form.title.trim() || 'Untitled',
      scope: form.scope,
      type: form.type.trim() || 'note',
      tags: form.tags.split(',').map((s) => s.trim()).filter(Boolean),
      body: form.body,
    };
    await onSave(entry); // app.js: adds collection/projectId, saves, sets kbStore.editing
    savedMsg = '✓ Saved'; // IPC takes longer than a microtask -> the reset effect has already run
  }
</script>

<ul id="kb-list">
  {#if !kbStore.entries.length}
    <li class="kb-empty">No entries.</li>
  {:else}
    {#each kbStore.entries as e (e.id)}
      <li>
        <button type="button" class="kb-item" class:active={kbStore.editing && kbStore.editing.id === e.id} onclick={() => onSelect(e.id)}>
          <div class="kb-item-title">{e.title}</div>
          <div class="kb-item-meta">
            <span class="kb-scope {e.scope}">{e.scope}</span>
            {#each (e.tags || []).slice(0, 4) as t}<span class="kb-tag">{t}</span>{/each}
          </div>
          {#if e.snippet}<div class="kb-item-snip">{e.snippet}</div>{/if}
        </button>
      </li>
    {/each}
  {/if}
</ul>

<div id="kb-detail">
  {#if !kbStore.editing}
    <div class="kb-empty">Select an entry or create a new one.</div>
  {:else}
    <div class="kb-form">
      <input class="kb-f" placeholder="Title" bind:value={form.title} bind:this={titleEl} />
      <div class="kb-f-row">
        <select class="kb-f" bind:value={form.scope}>
          <option value="project">Project</option>
          <option value="global">Global</option>
        </select>
        <input class="kb-f" placeholder="type (note, decision, person…)" bind:value={form.type} />
        <input class="kb-f" placeholder="tags, comma, separated" bind:value={form.tags} />
      </div>
      <textarea class="kb-f" placeholder="Knowledge (markdown)…" bind:value={form.body}></textarea>
      <div class="kb-form-actions">
        {#if form.id}<button onclick={() => onDelete(form.id)}>Delete</button>{/if}
        {#if form.id}<button onclick={() => onPatch(form.id)}>Patch…</button>{/if}
        <span class="kb-saved">{savedMsg}</span>
        <button class="primary" onclick={save}>Save</button>
      </div>
    </div>
  {/if}
</div>
