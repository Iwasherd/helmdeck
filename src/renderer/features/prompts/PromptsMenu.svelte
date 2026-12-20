<!-- Prompt library menu — thin wrapper over the reusable LibraryMenu.
     props: onInsert(p), onEdit(p), onImport(). -->
<script>
  import LibraryMenu from '../../shared/ui/LibraryMenu.svelte';
  import { promptsStore } from './model.svelte.js';

  let { onInsert = () => {}, onEdit = () => {}, onImport = () => {} } = $props();
</script>

<LibraryMenu
  kind="prompt"
  items={promptsStore.list}
  emptyText="No prompts yet. Create one or import from GitHub."
  importText="⬇ Import from GitHub repo"
  primaryTitle="Insert into message"
  onPrimary={onInsert}
  onEdit={onEdit}
  onImport={onImport}
/>
