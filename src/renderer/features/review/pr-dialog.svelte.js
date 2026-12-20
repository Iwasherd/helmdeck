// Create/edit pull-request dialog (singleton, like editor.svelte.js). openPrDialog seeds the
// fields + an async onSubmit; PrDialog.svelte renders and submitPrDialog awaits the action,
// keeping the dialog open and showing the error inline if it fails.
export const prDialogStore = $state({
  open: false, mode: 'create', title: '', body: '', base: '', head: '', branches: [], busy: false, error: '',
});
let onSubmitCb = null;

export function openPrDialog({ mode = 'create', title = '', body = '', base = '', head = '', branches = [], onSubmit } = {}) {
  onSubmitCb = onSubmit || null;
  Object.assign(prDialogStore, { open: true, mode, title, body, base, head, branches, busy: false, error: '' });
}

export function closePrDialog() { prDialogStore.open = false; prDialogStore.busy = false; }

export async function submitPrDialog() {
  const title = prDialogStore.title.trim();
  if (!title) { prDialogStore.error = 'Title is required'; return; }
  if (prDialogStore.mode === 'create') {
    if (!prDialogStore.base) { prDialogStore.error = 'Pick a base branch'; return; }
    if (prDialogStore.head && prDialogStore.head === prDialogStore.base) { prDialogStore.error = 'Source and base branch are the same'; return; }
  }
  prDialogStore.busy = true; prDialogStore.error = '';
  try {
    await onSubmitCb?.({ title, body: prDialogStore.body, base: prDialogStore.base, head: prDialogStore.head });
    prDialogStore.open = false;
  } catch (e) {
    prDialogStore.error = String(e?.message || e);
  } finally {
    prDialogStore.busy = false;
  }
}
