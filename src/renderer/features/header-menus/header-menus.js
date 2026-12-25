// Rich panels (commands/tasks/mcp/env/prompts/agents) still mount into legacy DOM
// anchors while those panels are being migrated. Session / Tools dropdown state lives
// in App.svelte.
const $ = (id) => document.getElementById(id);

const RICH_PANELS = ['cmd-menu', 'tasks-menu', 'mcp-menu', 'env-menu', 'prompts-menu', 'agents-menu', 'settings-menu', 'integrations-menu'];

// Anchor a menu element under a button (right edges aligned), clamped to the viewport.
function placeMenu(menuEl, btnEl) {
  menuEl.style.position = 'fixed';
  menuEl.style.right = 'auto';
  menuEl.hidden = false; // must be visible to measure its width
  const b = btnEl.getBoundingClientRect();
  const m = menuEl.getBoundingClientRect();
  let left = b.right - m.width;                 // menu right edge to button right edge
  left = Math.max(8, Math.min(left, window.innerWidth - m.width - 8));
  menuEl.style.left = `${left}px`;
  menuEl.style.top = `${b.bottom + 6}px`;
}

export function closeAllHeaderMenus() {
  for (const id of RICH_PANELS) {
    const el = $(id);
    if (el) el.hidden = true;
  }
}

// Open a rich panel anchored under its section button, then run an optional after().
export function openRichPanel(panel, anchor, after) {
  closeAllHeaderMenus();
  if (panel && anchor) placeMenu(panel, anchor);
  if (after) after();
}
