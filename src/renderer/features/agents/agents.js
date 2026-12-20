// Agent library (system-prompt personas applied on top of Claude Code). Logic only:
// load/persist via the gateway, fill the reactive store, switch the active project's
// agent (restarts the session), the create/edit dialog + GitHub import, and the header
// agent chip. The AgentsMenu island + its mount/onclick wiring live in app.js.
import deck from '../../shared/ipc/deck.js';
import { agentsStore } from './model.svelte.js';
import { openEditor } from '../../shared/ui/editor.svelte.js';
import { promptText } from '../../shared/ui/prompt.svelte.js';
import { state, activeProject } from '../../entities/session/session.js';
import { chatHeader } from '../chat/model.svelte.js';
import { renderModelChip } from '../model-picker/model-picker.js';
import { closeAllHeaderMenus } from '../header-menus/header-menus.js';
import { restartFresh } from '../command-menu/command-menu.js';
import { addInfo } from '../chat/ledger.js';

let agentLib = []; // { id, name, desc, body, source }

export async function loadAgents() {
  try { agentLib = (await deck.listAgents()) || []; } catch { agentLib = []; }
}
function persistAgents() { deck.saveAgents(agentLib); }
export function agentById(id) { return agentLib.find((a) => a.id === id) || null; }
export function activeAgentBody(project) {
  const a = project && project.agentId ? agentById(project.agentId) : null;
  return a ? a.body : '';
}

// Header chip: which agent persona is active on the current project (+ model chip).
export function updateAgentChip() {
  const p = activeProject();
  const ag = p && p.agentId ? agentById(p.agentId) : null;
  chatHeader.agent = ag ? `🎭 ${ag.name}` : '';
  renderModelChip(p);
}

// The AgentsMenu island renders the list; here we only fill the store.
export function renderAgentsMenu() {
  agentsStore.list = agentLib.slice();
  agentsStore.activeId = activeProject()?.agentId || null;
}

export async function switchAgent(id) {
  const p = activeProject();
  if (!p) return;
  if ((p.agentId || null) === id) { closeAllHeaderMenus(); return; }
  p.agentId = id;
  await deck.updateProject(p.id, { agentId: id });
  closeAllHeaderMenus();
  updateAgentChip();
  const ag = id ? agentById(id) : null;
  addInfo(p.id, ag ? `🎭 Switching to agent "${ag.name}" — restarting session…` : 'Switching to default Claude Code — restarting session…');
  // the system prompt only applies to a new session
  await restartFresh();
}

export function openAgentDialog(agent) {
  openEditor({
    title: agent ? 'Edit agent' : 'New agent',
    entity: agent,
    namePlaceholder: 'Name (e.g. Senior reviewer)',
    descPlaceholder: 'Short description (optional)',
    bodyPlaceholder: 'System prompt — the persona/instructions appended on top of Claude Code…',
    bodyRows: 12,
    onSave: (vals) => {
      if (agent) Object.assign(agent, vals);
      else agentLib.push({ id: `a_${Date.now()}_${Math.floor(Math.random() * 1e4)}`, ...vals, source: 'local' });
      persistAgents();
      renderAgentsMenu();
    },
    onDelete: () => {
      if (agent) {
        const wasActive = activeProject()?.agentId === agent.id;
        agentLib = agentLib.filter((x) => x !== agent);
        persistAgents();
        if (wasActive) switchAgent(null);
      }
      renderAgentsMenu();
    },
  });
}

export async function importAgentsFromGithub() {
  const url = await promptText('Import agents from GitHub', {
    desc: 'Public repo URL (e.g. a repo of .md agent files with name/description frontmatter)',
    placeholder: 'https://github.com/owner/repo',
  });
  if (!url) return;
  if (state.activeId) addInfo(state.activeId, `Importing agents from ${url}…`);
  try {
    const items = await deck.importGithubPrompts(url);
    if (!items || !items.length) { if (state.activeId) addInfo(state.activeId, 'No .md agents found.'); return; }
    let added = 0;
    for (const it of items) {
      if (agentLib.some((a) => a.source === 'github' && a.name === it.name)) continue;
      agentLib.push({ id: `agh_${Date.now()}_${added}`, name: it.name, desc: it.desc || '', body: it.body, source: 'github' });
      added++;
    }
    persistAgents();
    renderAgentsMenu();
    if (state.activeId) addInfo(state.activeId, `Imported ${added} agent(s).`);
  } catch (err) {
    if (state.activeId) addInfo(state.activeId, `Import failed: ${err?.message || err}`);
  }
}
