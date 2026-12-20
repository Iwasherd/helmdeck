// Universal modals: promptText() → Promise<string|null>, alertModal() → Promise<void>,
// confirmModal() → Promise<boolean>. InputDialog.svelte renders from promptStore and resolves
// via resolvePrompt(). Singleton helper (shared/ui): reactive store + imperative API in one place.
export const promptStore = $state({ open: false, alert: false, confirm: false, title: '', desc: '', value: '', placeholder: '', okLabel: 'OK', multiline: false });
let resolver = null;

export function promptText(title, { desc = '', value = '', placeholder = '', okLabel = 'OK', multiline = false } = {}) {
  return new Promise((resolve) => {
    resolver = resolve;
    Object.assign(promptStore, { open: true, alert: false, confirm: false, title, desc, value, placeholder, okLabel, multiline });
  });
}

// Single-button alert (OK). desc = message text.
export function alertModal(text, title = 'Error') {
  return new Promise((resolve) => {
    resolver = resolve;
    Object.assign(promptStore, { open: true, alert: true, confirm: false, title, desc: text, value: '', placeholder: '', okLabel: 'OK', multiline: false });
  });
}

// Two-button confirm → resolves true (OK) / false (Cancel). desc = message text.
export function confirmModal(text, { title = 'Confirm', okLabel = 'OK' } = {}) {
  return new Promise((resolve) => {
    resolver = resolve;
    Object.assign(promptStore, { open: true, alert: false, confirm: true, title, desc: text, value: '', placeholder: '', okLabel, multiline: false });
  });
}

export function resolvePrompt(val) {
  promptStore.open = false;
  const r = resolver;
  resolver = null;
  if (r) r(val);
}
