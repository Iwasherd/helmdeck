// Prompt library (reusable prompt snippets with {{placeholder}} support). Logic only:
// load/persist via the gateway, fill the reactive store, insert into the composer, and
// the create/edit dialog + GitHub import. The PromptsMenu island + its mount/onclick
// wiring live in app.js (they also touch the header hub).
import deck from '../../shared/ipc/deck.js';
import { promptsStore } from './model.svelte.js';
import { openEditor } from '../../shared/ui/editor.svelte.js';
import { promptText } from '../../shared/ui/prompt.svelte.js';
import { setComposerText } from '../composer/composer.js';
import { addInfo } from '../chat/ledger.js';
import { state } from '../../entities/session/session.js';

const $ = (id) => document.getElementById(id);

let promptLib = []; // { id, name, desc, body, source }

// Current library (read by the slash autocomplete).
export function promptList() { return promptLib; }

export async function loadPrompts() {
  try { promptLib = (await deck.listPrompts()) || []; } catch { promptLib = []; }
}
function persistPrompts() { deck.savePrompts(promptLib); }

// The PromptsMenu island renders the list; here we only fill the store.
export function renderPromptsMenu() { promptsStore.list = promptLib.slice(); }

// Insert a prompt into the composer (jump to the first {{placeholder}}).
export function insertPrompt(p) {
  const m = p.body.match(/\{\{.*?\}\}/);
  const sel = m ? [p.body.indexOf(m[0]), p.body.indexOf(m[0]) + m[0].length] : p.body.length;
  setComposerText(p.body, sel); // jump to the first {{placeholder}}, else caret to end
}

// Create/edit dialog (shared EditorDialog via openEditor).
export function openPromptDialog(prompt) {
  openEditor({
    title: prompt ? 'Edit prompt' : 'New prompt',
    entity: prompt,
    namePlaceholder: 'Name (e.g. Code review)',
    descPlaceholder: 'Short description (optional)',
    bodyPlaceholder: 'Prompt text…  Use {{variable}} placeholders if needed.',
    bodyRows: 10,
    onSave: (vals) => {
      if (prompt) Object.assign(prompt, vals);
      else promptLib.push({ id: `p_${Date.now()}_${Math.floor(Math.random() * 1e4)}`, ...vals, source: 'local' });
      persistPrompts();
      renderPromptsMenu();
    },
    onDelete: () => {
      if (prompt) { promptLib = promptLib.filter((x) => x !== prompt); persistPrompts(); }
      renderPromptsMenu();
    },
  });
}

// Import prompts/agents from a public GitHub repo.
export async function importPromptsFromGithub() {
  const url = await promptText('Import from GitHub', {
    desc: 'Public repo URL (optionally with a /tree/branch/path to a folder of .md files)',
    placeholder: 'https://github.com/owner/repo',
  });
  if (!url) return;
  addInfo(state.activeId, `Importing prompts from ${url}…`);
  try {
    const items = await deck.importGithubPrompts(url);
    if (!items || !items.length) { addInfo(state.activeId, 'No .md prompts/agents found in that repo path.'); return; }
    let added = 0;
    for (const it of items) {
      if (promptLib.some((p) => p.source === 'github' && p.name === it.name)) continue;
      promptLib.push({ id: `gh_${Date.now()}_${added}`, name: it.name, desc: it.desc || '', body: it.body, source: 'github' });
      added++;
    }
    persistPrompts();
    renderPromptsMenu();
    addInfo(state.activeId, `Imported ${added} prompt(s) from GitHub.`);
  } catch (err) {
    addInfo(state.activeId, `Import failed: ${err?.message || err}`);
  }
}
