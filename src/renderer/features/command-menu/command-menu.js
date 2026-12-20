// Session command dropdown: Helmdeck actions + the agent's slash commands. The list content
// is projected into commandMenuStore and rendered by App.svelte; the header hub
// (open/close/placement) lives in app.js. Also feeds slash autocomplete.
import deck from '../../shared/ipc/deck.js';
import { state, sessionState } from '../../entities/session/session.js';
import { dispatchNextQueued, send, setComposerText } from '../composer/composer.js';
import { addInfo, renderMessageWindow } from '../chat/ledger.js';
import { syncThinking } from '../chat/thinking.js';
import { renderProjects } from '../projects/projects.js';
import { registerUiActions, runUiAction } from '../shell/ui-actions.js';
import { commandMenuStore } from './model.svelte.js';

// Agent hooks live with the agents glue in app.js; injected via initCommandMenu so
// restartFresh can build the right system prompt.
let agentHooks = { activeAgentBody: () => '', agentById: () => null };

// These commands run with no arguments — send them immediately.
export const NO_ARG_COMMANDS = new Set([
  'compact', 'clear', 'cost', 'context', 'status', 'doctor', 'init',
  'review', 'security-review', 'todos', 'release-notes', 'usage', 'pr-comments',
]);

export const CMD_DESCRIPTIONS = {
  compact: 'Compact session context',
  clear: 'Clear context — start fresh',
  cost: 'Session cost and token usage',
  context: 'Context window usage',
  status: 'Session, context, and rate limits',
  model: 'Switch model (type a name)',
  doctor: 'Diagnose installation',
  init: 'Create CLAUDE.md for the project',
  review: 'Review a pull request',
  'security-review': 'Security review of changes',
  agents: 'Manage subagents',
  mcp: 'Manage MCP servers',
  memory: 'Edit memory (CLAUDE.md)',
  'add-dir': 'Add working directory (type a path)',
  todos: 'Show task list',
};

export function deckActions() {
  return [
    { name: 'Stop', desc: 'Stop the current agent turn', run: stopCurrentTurn },
    { name: '📊 Summarize changes', desc: 'Detailed summary of changes + flow diagrams', run: summarizeChanges },
    { name: 'QA current feature', desc: 'Test the current feature and save regression tests', run: () => runUiAction('project:qa-feature') },
    { name: 'Document project features', desc: 'Write a QA reference for how each project feature works', run: () => runUiAction('project:document-features') },
    { name: '🔄 New session', desc: 'Restart the agent without previous context', run: restartFresh },
    { name: '⇲ Compact', desc: 'Compact session context', run: () => runSlashCommand('compact') },
    { name: '🎙 Start Whisper', desc: 'Start the local speech-to-text container now', run: startWhisper },
    { name: '⏹ Stop Whisper', desc: 'Stop the local speech-to-text container and free GPU memory', run: stopWhisper },
  ];
}

async function startWhisper() {
  const id = state.activeId;
  try {
    const status = await deck.sttStart();
    if (id) addInfo(id, `Whisper is running (${status.model}). It stops after ${status.idleMinutes} min without use.`);
  } catch (err) {
    if (id) addInfo(id, `Whisper start failed: ${err?.message || err}`);
  }
}

async function stopWhisper() {
  const id = state.activeId;
  try {
    await deck.sttStop();
    if (id) addInfo(id, 'Whisper stopped. GPU memory is free. Dictation starts it again.');
  } catch (err) {
    if (id) addInfo(id, `Whisper stop failed: ${err?.message || err}`);
  }
}

export async function stopCurrentTurn() {
  const id = state.activeId;
  if (!id) return;
  try { await deck.interrupt(id); }
  catch (err) { addInfo(id, `Stop failed: ${err?.message || err}`); }
  const s = sessionState(id);
  s.busy = false;
  s.streamId = null;
  syncThinking();
  renderProjects();
}

const SUMMARY_PROMPT = `Produce a detailed **change summary** of the current working tree for a human reviewer.

First inspect the actual changes: run \`git status\`, \`git diff\`, \`git diff --staged\`. Use the project context (README, CLAUDE.md, structure) to understand the product. Base everything strictly on the real diff — do not invent.

Write a Markdown report with these sections, IN THIS ORDER:

## Overview
2–4 sentences: what this change set does.

## Business view
Explain the change from a **business / product** perspective — what value or behavior it delivers, who it's for, why it matters — as inferred from the project context. Then add ONE **Mermaid** diagram of the *business flow* (user/value perspective, NOT code internals). Nodes = business steps/actors, not functions. (No nodemap needed here.)

## How it fits (architecture)
Explain how this feature fits into the **overall project architecture**. Then add ONE **Mermaid** diagram showing the feature's place among the project's main components/modules/services (high level — boxes are modules, not individual functions). Highlight which boxes were touched by this change.

## Detailed code changes
THE MAIN PART. Go chunk by chunk through what was added/changed. For each important function/block: what it does, how it works, why it was written this way. Reference concrete files and symbols (path:symbol). Be genuinely detailed — this section is for deeply understanding the new code.

## Engineering decisions
Key technical decisions, tradeoffs and patterns introduced.

---
Diagram rules:
- Use the Mermaid type that **best fits** each case — don't force flowcharts:
  - \`flowchart\` — control flow / decisions
  - \`sequenceDiagram\` — call/IO order between parts
  - \`stateDiagram-v2\` — state machines
  - \`classDiagram\` — data shapes / class structure
  - \`erDiagram\` — data models / DB schema changes
  - \`journey\` — user journey (great for **Business view**)
  - \`mindmap\` — breaking a concept/feature into parts
  - \`sankey-beta\` — flows of quantities
  - \`gitGraph\` — branch/commit history
- Give nodes **stable, descriptive ids**.
- For any diagram whose nodes map to real code, add — *immediately after* its \`\`\`mermaid block — a \`\`\`nodemap block (JSON \`{ nodeId: "path:symbol" }\`) so the UI can link nodes to code. Business diagrams may skip nodemap.
- Keep labels short; several small diagrams beat one huge one.

Only add **per-function diagrams** when they genuinely aid understanding, or if I explicitly ask to drill into a function — otherwise keep the detail in the "Detailed code changes" text.

If there are no changes, say so plainly.`;

export function summarizeChanges() {
  if (!state.activeId) return;
  const s = sessionState(state.activeId);
  if (!s.running) { addInfo(state.activeId, 'Start a session first.'); return; }
  send(SUMMARY_PROMPT, { label: '📊 Summarize changes' });
}

export function renderCommandMenu(filter = '') {
  const q = filter.trim().toLowerCase();
  const s = state.activeId ? sessionState(state.activeId) : null;
  const groups = [];

  const actions = deckActions().filter(
    (a) => !q || a.name.toLowerCase().includes(q) || a.desc.toLowerCase().includes(q),
  );
  if (actions.length) groups.push({ title: 'Helmdeck', items: actions.map((a) => ({ name: a.name, desc: a.desc, run: a.run })) });

  const commands = (s?.slashCommands || []).filter((c) => !q || c.toLowerCase().includes(q));
  if (commands.length) {
    groups.push({
      title: 'Slash commands',
      items: commands.map((c) => ({ name: `/${c}`, desc: CMD_DESCRIPTIONS[c] || '', run: () => runSlashCommand(c) })),
    });
  }
  commandMenuStore.groups = groups;
}

export function runSlashCommand(name) {
  if (NO_ARG_COMMANDS.has(name)) {
    addInfo(state.activeId, `Running /${name}…`);
    send('/' + name);
  } else {
    const v = '/' + name + ' ';
    setComposerText(v, v.length);
  }
}

export async function restartFresh() {
  const id = state.activeId;
  if (!id) return;
  await deck.stopSession(id);
  const s = sessionState(id);
  s.running = false;
  s.busy = false;
  s.records = [];
  s.streamId = null;
  s.ctxFiles.clear();
  s.injectedPins.clear();
  s.injectedKb.clear();
  s.historyLoaded = true; // don't pull the previous history
  renderMessageWindow(s); // clear the active project's ledger
  // let the session stream close cleanly
  await new Promise((r) => setTimeout(r, 400));
  const proj = state.projects.find((p) => p.id === id);
  await deck.startSession(id, { resume: false, systemPrompt: agentHooks.activeAgentBody(proj) });
  s.running = true;
  void dispatchNextQueued(id);
  addInfo(id, 'New session started — no previous context');
  const ag = proj && proj.agentId ? agentHooks.agentById(proj.agentId) : null;
  if (ag) addInfo(id, `🎭 Agent: ${ag.name}`);
  renderProjects();
}

// Inject the agent hooks + wire the command-search input. Call after the shell mounts.
export function initCommandMenu(hooks) {
  if (hooks) agentHooks = hooks;
  registerUiActions({
    'command-menu:search': (value) => {
      commandMenuStore.search = value;
      renderCommandMenu(value);
    },
    'command-menu:run': (item) => {
      const menu = document.getElementById('cmd-menu');
      if (menu) menu.hidden = true;
      item?.run?.();
    },
  });
}
