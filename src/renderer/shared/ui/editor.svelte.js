// Generic create/edit form (name + desc + body) as a singleton, like promptText.
// openEditor() seeds the store + callbacks; EditorDialog.svelte renders and resolves.
export const editorStore = $state({
  open: false, title: '', name: '', desc: '', body: '',
  namePlaceholder: '', descPlaceholder: '', bodyPlaceholder: '', bodyRows: 10, canDelete: false,
});
let onSaveCb = null;
let onDeleteCb = null;

export function openEditor({
  title, entity = null,
  namePlaceholder = '', descPlaceholder = '', bodyPlaceholder = '', bodyRows = 10,
  onSave, onDelete,
}) {
  onSaveCb = onSave || null;
  onDeleteCb = onDelete || null;
  Object.assign(editorStore, {
    open: true, title,
    name: entity?.name || '', desc: entity?.desc || '', body: entity?.body || '',
    namePlaceholder, descPlaceholder, bodyPlaceholder, bodyRows, canDelete: !!entity,
  });
}

export function closeEditor() { editorStore.open = false; }

// Returns false when validation fails (so the view can refocus the name field).
export function saveEditor() {
  const name = editorStore.name.trim();
  const body = editorStore.body;
  if (!name || !body.trim()) return false;
  onSaveCb?.({ name, desc: editorStore.desc.trim(), body });
  editorStore.open = false;
  return true;
}

export function deleteEditor() {
  onDeleteCb?.();
  editorStore.open = false;
}
