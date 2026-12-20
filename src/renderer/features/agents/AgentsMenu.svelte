<!-- Agent library menu — thin wrapper over the reusable LibraryMenu.
     props: onSelect(id|null), onEdit(agent). -->
<script>
  import LibraryMenu from '../../shared/ui/LibraryMenu.svelte';
  import { agentsStore } from './model.svelte.js';

  let { onSelect = () => {}, onEdit = () => {} } = $props();
</script>

<LibraryMenu
  kind="agent"
  items={agentsStore.list}
  activeId={agentsStore.activeId}
  defaultRow={{ name: 'Default (Claude Code)', desc: 'No extra system prompt' }}
  emptyText="No agents yet. Create one or import from GitHub."
  primaryTitle="Use this agent (restarts the session)"
  onPrimary={(it) => onSelect(it ? it.id : null)}
  onEdit={onEdit}
/>
