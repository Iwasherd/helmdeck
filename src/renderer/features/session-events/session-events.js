// Session event stream: a thin layer over the pure reducer. reduceSessionEvent computes
// state changes + a list of effects; applyEffect is the single place that performs DOM/IPC.
// "Active project only" gating (gauge/tasks/commandMenu/chatStatus/refreshChanges) lives
// here, not in the reducer. Event logic is covered by lib/session-reducer.test.js.
// Also: renderHistory (replay a previous session into the ledger) and the MCP OAuth-link
// sniffer on CLI stderr.
import deck from '../../shared/ipc/deck.js';
import { state, sessionState, activeProject } from '../../entities/session/session.js';
import { reduceSessionEvent } from '../../lib/session-reducer.js';
import { setActivity, setBusy, renderContextGauge } from '../chat/thinking.js';
import { rec } from '../../lib/chat-log.js';
import { findRec, addBubble, touchChat, touchChatThrottled, addToolCard, completeToolCard, extractToolResultText, addInfo, persistChatRecords, addNodes } from '../chat/ledger.js';
import { chatHeader } from '../chat/model.svelte.js';
import { renderCommandMenu } from '../command-menu/command-menu.js';
import { renderTasks } from '../tasks/tasks.js';
import { stripTopicPrefix } from '../topics/topic-helpers.js';
import { stripTaskCard } from '../../../shared/task-block.js';
import { renderProjects } from '../projects/projects.js';
import { refreshChanges } from '../git/git.js';
import { usageContextTokens } from '../../lib/token-usage.js';
import { dispatchNextQueued } from '../composer/composer.js';
import { mcpAuthUrlFromStderr } from '../../../shared/mcp-auth.js';

// Replay a previous session's history into the ledger of its project.
export function renderHistory(projectId, history) {
  let lastUsage = null;
  const records = [];
  const toolById = new Map();
  const pushBubble = (cls, text, extra = {}) => {
    records.push(rec('bubble', { cls, text, ...extra }));
  };
  const pushTool = (toolId, name, input) => {
    const tool = rec('tool', { toolId, name, input, status: 'pending', resultText: '' });
    records.push(tool);
    toolById.set(toolId, tool);
  };
  const completeTool = (toolId, isError, resultText) => {
    const tool = toolById.get(toolId);
    if (tool) {
      tool.status = isError ? 'error' : 'done';
      tool.resultText = resultText || '';
    } else {
      completeToolCard(projectId, toolId, isError, resultText);
    }
  };
  for (const m of history) {
    if (m.parent_tool_use_id) continue; // skip sub-agents
    const msg = m.message;
    if (!msg) continue;
    if (m.type === 'assistant' && msg.usage) {
      lastUsage = { ...msg.usage, modelContextWindow: msg.modelContextWindow || msg.model_context_window };
    } // for context preload

    if (m.type === 'user') {
      // Messages sent from a topic tab or a task carry a header for the agent; show the user's text.
      const content = typeof msg.content === 'string' ? stripTopicPrefix(stripTaskCard(msg.content)) : msg.content;
      if (typeof content === 'string') {
        if (content.trim() && !content.startsWith('<')) pushBubble('user', content);
      } else if (Array.isArray(content)) {
        for (const block of content) {
          const text = block.type === 'text' ? stripTopicPrefix(stripTaskCard(block.text)) : '';
          if (block.type === 'text' && text.trim() && !text.startsWith('<')) {
            pushBubble('user', text);
          } else if (block.type === 'tool_result') {
            completeTool(block.tool_use_id, !!block.is_error, extractToolResultText(block.content));
          }
        }
      }
    } else if (m.type === 'assistant') {
      for (const block of msg.content || []) {
        if (block.type === 'text' && block.text.trim()) {
          pushBubble('assistant', block.text);
        } else if (block.type === 'tool_use') {
          pushTool(block.id, block.name, block.input);
        }
      }
    }
  }
  if (history.length) records.push(rec('bubble', { cls: 'info', text: '— previous session history —' }));
  if (records.length) addNodes(projectId, records);
  // Preload the context gauge from the last answer of the previous session so the ring
  // shows a value immediately, not only after the first message.
  if (lastUsage) {
    const s = sessionState(projectId);
    const win = Number(lastUsage.model_context_window || lastUsage.modelContextWindow || 0);
    if (win > 1000) s.ctxWindow = win;
    const used = usageContextTokens(lastUsage);
    if (used > 0) {
      s.ctxTokens = used;
      if (projectId === state.activeId) renderContextGauge(s);
    }
  }
}

function handleSessionEvent(projectId, event) {
  const s = sessionState(projectId);
  const effects = reduceSessionEvent(s, event);
  for (const fx of effects) applyEffect(projectId, s, fx);
}

// Effect executor: the only place with DOM/IPC.
function applyEffect(projectId, s, fx) {
  const active = projectId === state.activeId;
  switch (fx.k) {
    case 'activity':
      setActivity(projectId, fx.cat);
      break;
    case 'streamDelta': {
      let r = s.streamId != null ? findRec(projectId, s.streamId) : null;
      if (!r) { r = addBubble(projectId, 'assistant', '', { streaming: true }); s.streamId = r.id; }
      r.text += fx.text; // show as plain text while streaming
      touchChatThrottled(projectId); // coalesce fast token streams to one re-render per frame
      break;
    }
    case 'finalizeOrBubble': {
      const r = s.streamId != null ? findRec(projectId, s.streamId) : null;
      if (r) { r.text = fx.text; r.model = fx.model; r.streaming = false; s.streamId = null; touchChat(projectId); }
      else if (fx.text.trim()) addBubble(projectId, 'assistant', fx.text, { model: fx.model, streaming: false });
      break;
    }
    case 'resetStream':
      s.streamId = null;
      break;
    case 'gauge':
      if (active) renderContextGauge(s);
      break;
    case 'toolCard':
      addToolCard(projectId, fx.id, fx.name, fx.input);
      break;
    case 'toolResult':
      completeToolCard(projectId, fx.id, fx.isError, extractToolResultText(fx.content));
      break;
    case 'commandMenu':
      if (active) renderCommandMenu();
      break;
    case 'tasks':
      if (active) renderTasks(s);
      renderProjects(); // active tasks affect the left sidebar indicator (incl. background projects)
      break;
    case 'chatStatus':
      if (active) chatHeader.status = fx.text;
      break;
    case 'persistModel': {
      // remember the model on the project so we know the context window even before init
      const proj = state.projects.find((p) => p.id === projectId);
      if (fx.model && proj && proj.lastModel !== fx.model) {
        proj.lastModel = fx.model;
        deck.updateProject(projectId, { lastModel: fx.model });
      }
      break;
    }
    case 'info':
      addInfo(projectId, fx.text);
      break;
    case 'bubble':
      addBubble(projectId, fx.cls, fx.text);
      break;
    case 'busy':
      setBusy(projectId, fx.value);
      if (!fx.value) persistChatRecords(projectId);
      break;
    case 'queueNext':
      void dispatchNextQueued(projectId);
      break;
    case 'saveTrace':
      deck.traceSaveReport(fx.projectId, fx.symbol, fx.md);
      break;
    case 'refreshChanges':
      if (active) refreshChanges(activeProject());
      break;
    case 'mcpStderr':
      handleMcpStderr(projectId, fx.text);
      break;
  }
}

// Catch an MCP OAuth link in CLI stderr and open the sign-in page.
let pendingMcpAuth = 0; // timestamp of the last Authenticate click
const shownMcpAuthLinks = new Map();
const MCP_AUTH_LINK_DEDUP_MS = 60 * 1000;

// Called by the MCP "Authenticate" action; lets handleMcpStderr auto-open an OAuth link
// found in stderr within the next minute.
export function markMcpAuthPending() { pendingMcpAuth = Date.now(); }

function handleMcpStderr(projectId, text) {
  console.log('[deck][stderr]', text.trim());
  const url = mcpAuthUrlFromStderr(text);
  if (!url) return;
  // auto-open only if the user recently clicked Authenticate (within a minute)
  const recent = Date.now() - pendingMcpAuth < 60000;
  if (recent) {
    pendingMcpAuth = 0;
    deck.openExternal(url);
    addInfo(projectId, `Opening MCP authentication page in your browser…`);
  }
  const dedupKey = `${projectId}:${url}`;
  const lastShown = shownMcpAuthLinks.get(dedupKey) || 0;
  if (Date.now() - lastShown < MCP_AUTH_LINK_DEDUP_MS) return;
  shownMcpAuthLinks.set(dedupKey, Date.now());
  // always show a clickable link as a fallback
  // (link → ChatLog makes the bubble clickable, click calls onOpenLink)
  addInfo(projectId, `🔑 MCP auth link (click to open): ${url}`, { link: url });
}

// Register the live session-event subscription (idempotent at module scope: imported once).
deck.onSessionEvent((projectId, event) => {
  try { handleSessionEvent(projectId, event); }
  catch (err) { console.error('[deck] session event error:', err, event?.type); }
});
