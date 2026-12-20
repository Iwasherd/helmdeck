// Generic context menu + anchored dropdown, as a singleton.
//   showContextMenu(x, y, items)  — items: [{sep}] | [{label, icon, meta, danger, action}]
//   promptMenu(anchorEl, options) — Promise<value|null>; options: [{sep}] | [{label, icon, meta, value}]
// ContextMenu.svelte renders from the store and calls pickItem on choice.
export const ctxMenuStore = $state({ open: false, x: 0, y: 0, items: [] });
let resolver = null; // set while a promptMenu() is pending

function reset() { ctxMenuStore.open = false; ctxMenuStore.items = []; }

export function showContextMenu(x, y, items) {
  resolver = null;
  ctxMenuStore.items = items;
  Object.assign(ctxMenuStore, { open: true, x, y });
}

export function hideContextMenu() {
  const r = resolver;
  resolver = null;
  reset();
  if (r) r(null); // a pending promptMenu was dismissed
}

export function promptMenu(anchorEl, options) {
  return new Promise((resolve) => {
    resolver = resolve;
    const rect = (anchorEl || document.body).getBoundingClientRect();
    ctxMenuStore.items = options;
    Object.assign(ctxMenuStore, { open: true, x: rect.left, y: rect.bottom + 4 });
  });
}

// Called by the component when an item is chosen.
export function pickItem(item) {
  const r = resolver;
  resolver = null;
  reset();
  if (r) r(item.value);                 // promptMenu mode
  else if (item.action) item.action();  // context-menu mode
}
