'use strict';

// The single boundary to the preload bridge: all deck.* go through the gateway (snapshot on send).
import deck from './shared/ipc/deck.js';

// Design system: theme tokens + generated UnoCSS utilities (order does not matter —
// utilities reference var(--…), which are resolved at application time).
import './theme.css';
import 'virtual:uno.css';
// Redesign design-system layer (handoff): self-hosted fonts + .deck-shell tokens/atoms.
// Scoped to .deck-shell, so this is inert until the new shell opts in.
import '@fontsource/hanken-grotesk/400.css';
import '@fontsource/hanken-grotesk/500.css';
import '@fontsource/hanken-grotesk/600.css';
import '@fontsource/hanken-grotesk/700.css';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/500.css';
import '@fontsource/jetbrains-mono/600.css';
import './design/ds.css';
import './design/surfaces.css';
import './design/shell.css';
import './design/components.css';
import './design/review.css';
import './design/debug.css';
import { initTheme, registerWidgetThemer } from './shared/theme/index.js';
import ThemeToggle from './shared/ui/ThemeToggle.svelte';
import CodeBlock from './features/chat/CodeBlock.svelte';
import InputDialog from './shared/ui/InputDialog.svelte';
import { promptText, alertModal } from './shared/ui/prompt.svelte.js';
import ExcludesDialog from './features/excludes/ExcludesDialog.svelte';
import { excludesStore } from './features/excludes/model.svelte.js';
import { openExcludes, setExcludes } from './features/excludes/excludes.js';
import EditorDialog from './shared/ui/EditorDialog.svelte';
import PrDialog from './features/review/PrDialog.svelte';
import OpenProjectDialog from './features/open-project/OpenProjectDialog.svelte';
import AttachDialog from './features/attach/AttachDialog.svelte';
import { openAttach } from './features/attach/attach.js';
import BranchPicker from './features/branch-picker/BranchPicker.svelte';
import { pickExistingBranch } from './features/branch-picker/branch-picker.js';
import { openFileSearch, configureFileSearch } from './features/filesearch/filesearch.js';
import { togglePalette } from './features/command-palette/command-palette.js';
import ContextMenu from './shared/ui/ContextMenu.svelte';
import { showContextMenu, promptMenu } from './shared/ui/context-menu.svelte.js';

// Pure logic extracted from the monolith (Stage A of the migration) — covered by tests in lib/*.test.js
import { effectiveCtxWindow } from './lib/context.js';
import { isDeclarationLine } from './lib/symbol-defs.js';
import { mixColor } from './lib/color.js';
import Treemap from './features/treemap/Treemap.svelte';
import { openTreemap, closeTreemap } from './features/treemap/treemap.js';
import DepGraph from './features/dep-graph/DepGraph.svelte';
import CodeNavPopover from './features/code-nav/CodeNavPopover.svelte';
import DiffModal from './features/diff/DiffModal.svelte';
import { fmtTok, estTokens } from './lib/format.js';
import { shortModelName } from './lib/model-name.js';
import { mount } from 'svelte';
import ContextGauge from './features/context/ContextGauge.svelte';
import ThinkingStrip from './features/chat/ThinkingStrip.svelte';
import BackgroundTasks from './features/tasks/BackgroundTasks.svelte';
import { renderTasks, stopTask, loadOutput } from './features/tasks/tasks.js';
import McpPanel from './features/mcp/McpPanel.svelte';
import { refreshServers, needsAuthCount, reconnect as mcpReconnect, toggle as mcpToggle } from './features/mcp/mcp.js';
import CtxPanel from './features/context/CtxPanel.svelte';
import PromptsMenu from './features/prompts/PromptsMenu.svelte';
import AgentsMenu from './features/agents/AgentsMenu.svelte';
import KbModal from './features/kb/KbModal.svelte';
import EnvPanel from './features/env/EnvPanel.svelte';
import SettingsPanel from './features/preferences/SettingsPanel.svelte';
import IntegrationsPanel from './features/integrations/IntegrationsPanel.svelte';
import ProjectList from './features/projects/ProjectList.svelte';
import ChangesList from './features/changes/ChangesList.svelte';
import ChatLog from './features/chat/ChatLog.svelte';
import SlashMenu from './features/composer/SlashMenu.svelte';
import MentionMenu from './features/composer/MentionMenu.svelte';
import { groupChanges } from './lib/changes-list.js';
import { buildCtxBreakdown } from './lib/ctx-breakdown.js';
import { parseSlash, parseMention, wrapIndex, rankMentions, insertMention, filterSlash, smartListBreak, smartListIndent, smartListAutoStart } from './lib/composer.js';
import { ctxGauge, thinking, depGraphStore, codeNav, diffModal, ctxPanelStore, promptsStore, agentsStore, kbStore, envStore, projectsStore, changesStore, chatStore, slashMenuStore, mentionMenuStore } from './lib/uiStore.svelte.js';
// Domain model (entities): authoritative flat state + pure ops. Kept flat by design
// (see entities/session/session.js) — the active project is projected into feature stores.
import { state, sessionState, activeProject } from './entities/session/session.js';
import { sidePanel } from './features/side-panel/model.svelte.js';
import { chatHeader } from './features/chat/model.svelte.js';
import { liveRecords, touchChat, findRec, addNode, addBubble, addInfo, addCollapsiblePrompt, addToolCard, extractToolResultText, completeToolCard } from './features/chat/ledger.js';
import { toggleBrowser, initBrowser, openInDeckBrowser } from './features/browser/browser.js';
import { toggleTerminal, initTerminal } from './features/terminal/terminal.js';
import { renderModelChip, initModelPicker } from './features/model-picker/model-picker.js';
import { initEnginePicker } from './features/engine/engine.js';
import { openFile, initViewer, recentViewerFiles } from './features/viewer/viewer.js';
import { initGit } from './features/git/git.js';
import { initDiff } from './features/diff/diff.js';
import { setBusy, syncThinking, setActivity, renderContextGauge } from './features/chat/thinking.js';
import { send, dispatchNextQueued, autoGrowInput, initComposer, kbAutoInjectOn, setComposerText } from './features/composer/composer.js';
import { composerStore } from './features/composer/model.svelte.js';
import { renderAssistant, buildEditPreview, summarizeToolInput, setMermaidRenderer, setMarkdownLinkHandler, setMarkdownImageLoader, setMarkdownImageOpener } from './features/chat/render.js';
import { createLocalImageLoader, localFilePath, localImagePath } from './features/chat/local-images.js';
import { renderMermaidIn, initDiagram } from './features/diagram/diagram.js';
import { onPermAllow, onPermDeny, onPermAllowAll, onQuestionSubmit, togglePermMode } from './features/permissions/permissions.js';
import { traceSymbol, askAboutSelection } from './features/trace/trace.js';
import { initColumnResize } from './features/layout/column-resize.js';
import { renderCommandMenu, runSlashCommand, summarizeChanges, restartFresh, deckActions, CMD_DESCRIPTIONS, NO_ARG_COMMANDS, initCommandMenu } from './features/command-menu/command-menu.js';
import { commandMenuStore } from './features/command-menu/model.svelte.js';
import { markMcpAuthPending } from './features/session-events/session-events.js';
import { closeAllHeaderMenus, openRichPanel } from './features/header-menus/header-menus.js';
import { registerHeaderActions } from './features/header-menus/header-actions.js';
import { loadPrompts, renderPromptsMenu, insertPrompt, openPromptDialog, importPromptsFromGithub, promptList } from './features/prompts/prompts.js';
import { loadAgents, agentById, activeAgentBody, renderAgentsMenu, switchAgent, openAgentDialog, importAgentsFromGithub } from './features/agents/agents.js';
import { renderTreeRoot, initFileTree } from './features/file-tree/file-tree.js';
import { ensureFileIndex, resetFileIndex } from './features/file-index/file-index.js';
import { refreshProjects, selectProject, autoLinkWorktrees, initProjects, dispatchMonitorTask } from './features/projects/orchestrator.js';
import { renderProjects } from './features/projects/projects.js';
import { startProjectQa } from './features/project-qa/project-qa.js';
import { documentProjectFeatures } from './features/project-qa/feature-documentation.js';
import App from './App.svelte';
import { monitorEvent } from './shared/runtime/monitor.js';
import { registerUiActions } from './features/shell/ui-actions.js';

// Single-root: render the shell FIRST so the rest of app.js can query/mount into its
// DOM (transitional — getElementById stays until each region is reactified).
mount(App, { target: document.getElementById('app') });

const $ = (id) => document.getElementById(id);

function startRendererResourceDiagnostics() {
  if (globalThis.__deckRendererResourceDiagnostics) return;
  globalThis.__deckRendererResourceDiagnostics = true;
  let last = performance.now();
  const timer = setInterval(() => {
    const now = performance.now();
    const drift = now - last - 1000;
    last = now;
    if (drift < 1000) return;
    const memory = performance.memory || {};
    const payload = {
      driftMs: Math.round(drift),
      activeId: state.activeId,
      projects: state.projects.length,
      records: chatStore.records.length,
      renderedRecords: Math.max(0, chatStore.records.length - chatStore.winStart),
      jsHeapUsedMB: memory.usedJSHeapSize ? Math.round(memory.usedJSHeapSize / 1024 / 1024) : null,
      jsHeapTotalMB: memory.totalJSHeapSize ? Math.round(memory.totalJSHeapSize / 1024 / 1024) : null,
      visibility: document.visibilityState,
      browserMounted: !!document.getElementById('br-view'),
      terminalMounted: !!document.getElementById('term'),
    };
    console.warn('[perf][renderer-stall]', JSON.stringify(payload));
    monitorEvent('perf:renderer-stall', payload);
  }, 1000);
  timer.unref?.();
}
startRendererResourceDiagnostics();

// Theme as early as possible: set data-theme on <html> before mounting the islands.
initTheme();
mount(ThemeToggle, { target: $('theme-toggle-mount') });
mount(InputDialog, { target: document.body }); // universal prompt (promptText)
mount(EditorDialog, { target: document.body }); // create/edit form (openEditor)
mount(PrDialog, { target: document.body }); // create/edit pull request (openPrDialog)

// --- Message feed: record model + Svelte island (Stage 8) ---
// Source of truth for the active project — chatStore.records (reactive proxy).
// Background projects accumulate records in s.records (plain); on switch we save
// a snapshot and load anew. Virtualization and scrolling are owned by ChatLog.svelte.

// Chat ledger (records model + bubble/tool builders) moved to features/chat/ledger.js.




// --- Dependency graph — Svelte island DepGraph (Stage D, Cytoscape wrapper) ---
mount(DepGraph, { target: $('graph-mount') });

async function openDepGraph() {
  if (typeof globalThis.cytoscape === 'undefined') { if (state.activeId) addInfo(state.activeId, 'Graph library not loaded'); return; }
  const project = activeProject();
  if (!project) return;
  depGraphStore.onOpenFile = (id) => { const p = activeProject(); if (p) openFile(`${p.dir}/${id}`); };
  Object.assign(depGraphStore, { error: '', empty: false, data: null, stats: '', loading: true, open: true });
  let g;
  try { g = await deck.depGraph(project.dir); }
  catch (e) { depGraphStore.loading = false; depGraphStore.error = `Failed: ${String(e?.message || e)}`; return; }
  depGraphStore.loading = false;
  if (!g.nodes.length) { depGraphStore.empty = true; return; }
  depGraphStore.stats = `${g.nodes.length} files · ${g.edges.length} deps · ${g.changedCount} changed`;
  depGraphStore.data = g; // triggers graph building in the component
}
function closeGraph() { depGraphStore.open = false; }

// --- Treemap / heatmap — features/treemap (openTreemap/closeTreemap write the store) ---
mount(Treemap, { target: $('treemap-mount') });

// Change map: size = volume of edits, color = share of additions (red→green)
async function openChangeMap() {
  const p = activeProject();
  if (!p) return;
  let stat;
  try { stat = await deck.gitDiffStat(p.dir); } catch { stat = []; }
  stat = (stat || []).filter((s) => (s.added + s.removed) > 0);
  if (!stat.length) { if (state.activeId) addInfo(state.activeId, 'No changes to map.'); return; }
  const items = stat.map((s) => {
    const name = s.file.slice(s.file.lastIndexOf('/') + 1);
    const dir = s.file.slice(0, s.file.length - name.length);
    const churn = s.added + s.removed;
    const ratio = churn ? s.added / churn : 0.5;
    return {
      label: name, note: `+${s.added} −${s.removed}`, value: churn,
      color: mixColor('#d06c5d', '#7fb069', ratio),
      tip: `${s.file}\n+${s.added}  −${s.removed}`, path: `${p.dir}/${s.file}`,
    };
  });
  openTreemap('Change map · size = churn · color = added vs removed',
    '<span class="tm-leg"><i style="background:#d06c5d"></i>removed</span><span class="tm-leg"><i style="background:#7fb069"></i>added</span>',
    items, (c) => { closeTreemap(); openFile(c.path); });
}

// Context treemap: size = tokens of context parts
async function openContextMap() {
  const p = activeProject();
  if (!p || !state.activeId) return;
  const s = sessionState(state.activeId);
  const pins = p.pinnedContext || [];
  const [memory, fileSizes, pinSizes] = await Promise.all([
    deck.contextMemory(p.dir).catch(() => []),
    deck.contextFileSizes([...s.ctxFiles]).catch(() => []),
    deck.contextFileSizes(pins.map((r) => `${p.dir}/${r}`)).catch(() => []),
  ]);
  const items = [];
  const memT = memory.reduce((a, m) => a + estTokens(m.chars), 0);
  const fileT = fileSizes.reduce((a, f) => a + estTokens(f.chars), 0);
  const pinT = pinSizes.reduce((a, f) => a + estTokens(f.chars), 0);
  const rest = Math.max(0, (s.ctxTokens || 0) - memT - fileT - pinT);
  for (const m of memory) items.push({ label: m.label.split('/').pop(), note: `~${fmtTok(estTokens(m.chars))}`, value: estTokens(m.chars), color: '#6a8caf', tip: m.path });
  for (const f of fileSizes) { const n = f.path.slice(f.path.lastIndexOf('/') + 1); items.push({ label: n, note: `~${fmtTok(estTokens(f.chars))}`, value: estTokens(f.chars), color: '#8a7fb0', tip: f.path, path: f.path }); }
  pins.forEach((rel, i) => items.push({ label: rel.split('/').pop(), note: `~${fmtTok(estTokens(pinSizes[i]?.chars))}`, value: estTokens(pinSizes[i]?.chars), color: '#d97757', tip: `pinned: ${rel}`, path: `${p.dir}/${rel}` }));
  if (rest > 0) items.push({ label: 'Conversation & system', note: `~${fmtTok(rest)}`, value: rest, color: '#4a473d', tip: 'History, system prompt, tool defs' });
  if (!items.length) { addInfo(state.activeId, 'No context measured yet.'); return; }
  closeCtxPanel();
  openTreemap('Context window · size = tokens',
    '<span class="tm-leg"><i style="background:#d97757"></i>pinned</span><span class="tm-leg"><i style="background:#8a7fb0"></i>files</span><span class="tm-leg"><i style="background:#6a8caf"></i>memory</span><span class="tm-leg"><i style="background:#4a473d"></i>history</span>',
    items, (c) => { if (c.path) { closeTreemap(); openFile(c.path); } });
}



// Add a message bubble (record). extra — extra record fields (model, link, streaming…).
// Render the assistant body into a DOM node: markdown (+mermaid/hljs) + model badge.
// Called from ChatLog (use:assistantBody). The badge is the last child node of .msg.md.




// Context window sizing lives in lib/context.js. The widget uses only measured SDK usage
// plus model/SDK window metadata; it does not infer a bigger window from high usage.

// --- Context inspector: breakdown of what is in the context right now ---
function openCtxPanel() {
  const panel = $('ctx-panel');
  const gauge = $('ctx-gauge');
  if (!panel || !gauge) return;
  if (!panel.hidden) { panel.hidden = true; return; }
  panel.hidden = false;
  // position the popover above the context ring
  panel.style.position = 'fixed';
  panel.style.visibility = 'hidden';
  const g = gauge.getBoundingClientRect();
  const ph = panel.getBoundingClientRect();
  let left = Math.min(Math.max(8, g.left), window.innerWidth - ph.width - 8);
  panel.style.left = `${left}px`;
  panel.style.top = 'auto';
  panel.style.bottom = `${window.innerHeight - g.top + 8}px`;
  panel.style.visibility = 'visible';
  renderCtxPanel();
}
function closeCtxPanel() { const p = $('ctx-panel'); if (p) p.hidden = true; }

// Mount the Svelte island of the context ring (clicking it opens the breakdown panel)
mount(ContextGauge, { target: $('ctx-gauge-mount'), props: { onOpen: openCtxPanel } });

// Context inspector body — Svelte island CtxPanel; renderCtxPanel fills the store.
mount(CtxPanel, {
  target: $('ctx-panel-body'),
  props: {
    onAction: (type, payload) => {
      if (type === 'unpin') togglePin(payload);
      else if (type === 'edit-memory') { closeCtxPanel(); openFile(payload); }
      else if (type === 'exclude') excludeFromContext(payload);
      else if (type === 'compact') { closeCtxPanel(); if (state.activeId) { addInfo(state.activeId, 'Running /compact…'); send('/compact'); } }
      else if (type === 'manage-env') { closeCtxPanel(); openRichPanel(envMenu, toolsBtn, () => renderEnv()); }
      else if (type === 'manage-mcp') { closeCtxPanel(); openRichPanel(mcpMenu, toolsBtn, () => refreshMcp()); }
    },
  },
});
registerUiActions({
  'git:changemap': () => openChangeMap(),
  'context:close': closeCtxPanel,
  'context:refresh': (e) => { e?.stopPropagation?.(); renderCtxPanel(); },
  'context:treemap': (e) => { e?.stopPropagation?.(); openContextMap(); },
  'window:click': (e) => {
    const p = $('ctx-panel');
    if (p && !p.hidden && !p.contains(e.target) && e.target.closest('#ctx-gauge') == null) {
      p.hidden = true;
    }
  },
  'global:keydown': (e) => {
    if (e.key === 'Escape' && depGraphStore.open) closeGraph();
    if (e.key === 'Escape') closeCtxPanel();
  },
});

// Fills ctxPanelStore with breakdown data; rendering is done by the CtxPanel island.
async function renderCtxPanel() {
  const project = activeProject();
  if (!project) { ctxPanelStore.hasProject = false; ctxPanelStore.breakdown = null; return; }
  ctxPanelStore.hasProject = true;
  const s = sessionState(state.activeId);
  ctxPanelStore.loading = true;

  const pins = project.pinnedContext || [];
  const [memory, fileSizes, pinSizes] = await Promise.all([
    deck.contextMemory(project.dir).catch(() => []),
    deck.contextFileSizes([...s.ctxFiles]).catch(() => []),
    deck.contextFileSizes(pins.map((r) => `${project.dir}/${r}`)).catch(() => []),
  ]);

  ctxPanelStore.breakdown = buildCtxBreakdown({
    pins, memory, fileSizes, pinSizes,
    used: s.ctxTokens || 0,
    win: effectiveCtxWindow(s),
    model: s.model,
    projectDir: project.dir,
    toolCount: (s.tools || []).length,
    skillCount: (s.skills || []).length,
  });
  ctxPanelStore.loading = false;
}

function excludeFromContext(rel) {
  const project = activeProject();
  if (!project) return;
  const arr = [...new Set([...(project.excludes || []), rel])];
  deck.updateProject(project.id, { excludes: arr }).then(() => {
    project.excludes = arr;
    // deny rules apply to the LIVE session immediately (index.js → sessions.applyExcludes),
    // no restart needed. But only /compact frees what was already sent to the history.
    addInfo(project.id, `Excluded "${rel}" — agent can't read it anymore (applied now). To free already-loaded content, run /compact.`);
    renderCtxPanel();
  });
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

function isWebUrl(href) {
  return /^https?:\/\//i.test(String(href || ''));
}

// Local file behind a chat link: absolute, file://, or relative to the active project.
function chatLinkPath(href) {
  return localFilePath(href, activeProject()?.dir || '');
}

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); } catch { /* clipboard can be denied */ }
}

function showLinkMenu(href, ev, anchor) {
  const raw = String(href || '');
  const filePath = chatLinkPath(raw);
  const x = ev?.clientX ?? anchor?.getBoundingClientRect?.().left ?? 16;
  const y = ev?.clientY ?? anchor?.getBoundingClientRect?.().bottom ?? 16;
  if (isWebUrl(raw)) {
    showContextMenu(x, y, [
      { label: 'Open in Helmdeck browser', icon: 'i-lucide-globe', action: () => openInDeckBrowser(raw) },
      { label: 'Open in system browser', icon: 'i-lucide-external-link', action: () => deck.openExternal(raw) },
      { sep: true },
      { label: 'Copy link', icon: 'i-lucide-copy', action: () => copyText(raw) },
    ]);
    return;
  }
  if (filePath) {
    showContextMenu(x, y, [
      { label: 'Reveal in folder', icon: 'i-lucide-folder-open', action: () => deck.revealPath(filePath) },
      { label: 'Open file', icon: 'i-lucide-file', action: () => deck.openExternal(filePath) },
      { sep: true },
      { label: 'Copy path', icon: 'i-lucide-copy', action: () => copyText(filePath) },
    ]);
  }
}

function openChatLink(href, ev = null, anchor = null, opts = {}) {
  const raw = String(href || '');
  if (!raw) return;
  if (opts.menu || ev?.altKey || ev?.metaKey || ev?.ctrlKey || ev?.shiftKey) {
    showLinkMenu(raw, ev, anchor);
    return;
  }
  const filePath = isWebUrl(raw) ? null : chatLinkPath(raw);
  if (isWebUrl(raw)) openInDeckBrowser(raw);
  else if (filePath) deck.openExternal(filePath); // default app; Alt/right-click offers Reveal in folder
  else if (!raw.startsWith('#')) deck.openExternal(raw);
}

setMarkdownLinkHandler(openChatLink);
// ![alt](output/chart.png) resolves against the active project; absolute paths load as is.
setMarkdownImageLoader(createLocalImageLoader({
  readFile: (filePath) => deck.readFile(filePath),
  projectDir: () => activeProject()?.dir || '',
}));
// Click on a chat image: local files open full size in the viewer, web images in the Helmdeck browser.
setMarkdownImageOpener((src) => {
  const filePath = localImagePath(src, activeProject()?.dir || '');
  if (filePath) openFile(filePath);
  else if (isWebUrl(src)) openInDeckBrowser(src);
});



// Chat feed (Stage 8). Heavy rendering (markdown/diff/preview) stays in app.js
// and is passed through via callbacks; card interactivity — via onPerm*/onQuestionSubmit.
mount(ChatLog, {
  target: $('messages-mount'),
  props: {
    renderAssistant: (node, text, model) => renderAssistant(node, text, model),
    buildPreview: (name, input) => buildEditPreview(name, input),
    summarize: (name, input) => summarizeToolInput(name, input),
    onOpenLink: (url) => openChatLink(url),
    onTraceRefresh: (symbol, filePath) => traceSymbol(symbol, filePath, true),
    onAllow: (r) => onPermAllow(r),
    onDeny: (r) => onPermDeny(r),
    onAllowAll: (r) => onPermAllowAll(r),
    onQuestionSubmit: (r, answers) => onQuestionSubmit(r, answers),
  },
});

function togglePin(rel) {
  const project = activeProject();
  if (!project) return;
  const cur = new Set(project.pinnedContext || []);
  const adding = !cur.has(rel);
  if (adding) cur.add(rel); else cur.delete(rel);
  const arr = [...cur];
  project.pinnedContext = arr;
  deck.updateProject(project.id, { pinnedContext: arr });
  if (!adding) {
    // unpin: do not inject in the next session (stays in the current history)
    const s = sessionState(project.id);
    s.injectedPins.delete(rel);
  }
  addInfo(project.id, adding ? `📌 Pinned to context: ${rel}` : `Unpinned: ${rel}`);
  const panel = $('ctx-panel');
  if (panel && !panel.hidden) renderCtxPanel();
}

// Finds @-mentions in text and returns blocks with file contents
registerUiActions({
  'composer:send': () => send(),
  'composer:input': () => { autoGrowInput(); detectSlash(); detectMention(); },
  'composer:keydown': (e) => {
    // slash-command menu navigation takes priority
    if (slashMenuStore.items.length) {
      if (e.key === 'ArrowDown') { e.preventDefault(); moveSlash(1); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); moveSlash(-1); return; }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); chooseSlash(); return; }
      if (e.key === 'Escape') { e.preventDefault(); hideSlashMenu(); return; }
    }
    // then the @-mention menu
    if (mentionMenuStore.items.length) {
      if (e.key === 'ArrowDown') { e.preventDefault(); moveMention(1); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); moveMention(-1); return; }
      if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); chooseMention(); return; }
      if (e.key === 'Escape') { e.preventDefault(); hideMentionMenu(); return; }
    }
    if (e.key === 'Tab') {
      const next = smartListIndent(composerStore.text, e.currentTarget.selectionStart, e.currentTarget.selectionEnd, e.shiftKey ? 'out' : 'in');
      if (next) {
        e.preventDefault();
        setComposerText(next.value, next.selection);
        return;
      }
    }
    if (e.key === ' ') {
      const next = smartListAutoStart(composerStore.text, e.currentTarget.selectionStart, e.currentTarget.selectionEnd);
      if (next) {
        e.preventDefault();
        setComposerText(next.value, next.caret);
        return;
      }
    }
    if (e.key === 'Enter' && e.shiftKey) {
      const next = smartListBreak(composerStore.text, e.currentTarget.selectionStart, e.currentTarget.selectionEnd);
      if (next) {
        e.preventDefault();
        setComposerText(next.value, next.caret);
        return;
      }
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      send(undefined, { immediate: e.ctrlKey || e.metaKey });
    }
  },
  'composer:blur': () => setTimeout(() => { hideMentionMenu(); hideSlashMenu(); }, 150),
});

// --- Slash command autocomplete (/ at the start of the message) ---
// Position of the fixed menu relative to the composer (passed into the store; CSS gives position:fixed).
function menuPos(maxW) {
  const box = $('composer-box').getBoundingClientRect();
  return { left: box.left, width: Math.min(maxW, box.width), bottom: window.innerHeight - box.top + 6 };
}

function detectSlash() {
  const el = $('input');
  const q = parseSlash(el.value.slice(0, el.selectionStart));
  if (q === null) { hideSlashMenu(); return; }
  showSlashMenu(q);
}

function showSlashMenu(query) {
  const s = state.activeId ? sessionState(state.activeId) : null;
  const items = filterSlash(query, {
    deckActions: deckActions(),
    slashCommands: s?.slashCommands || [],
    prompts: promptList(),
    cmdDescriptions: CMD_DESCRIPTIONS,
  });
  if (!items.length) { hideSlashMenu(); return; }
  slashMenuStore.items = items;
  slashMenuStore.sel = 0;
  slashMenuStore.pos = menuPos(520);
  slashMenuStore.open = true;
}

function moveSlash(delta) {
  slashMenuStore.sel = wrapIndex(slashMenuStore.sel, delta, slashMenuStore.items.length);
}

function chooseSlash(i = slashMenuStore.sel) {
  const it = slashMenuStore.items[i];
  hideSlashMenu();
  if (!it) return;
  if (it.prompt) { insertPrompt(it.prompt); return; }
  if (it.run) { setComposerText(''); it.run(); return; }
  if (it.cmd) {
    if (NO_ARG_COMMANDS.has(it.cmd)) {
      setComposerText(''); runSlashCommand(it.cmd);
    } else {
      const v = '/' + it.cmd + ' ';
      setComposerText(v, v.length);
    }
  }
}

function hideSlashMenu() {
  slashMenuStore.items = [];
  slashMenuStore.open = false;
}

// --- @-mention file autocomplete ---
function detectMention() {
  const el = $('input');
  const parsed = parseMention(el.value.slice(0, el.selectionStart));
  if (!parsed) { hideMentionMenu(); return; }
  mentionMenuStore.at = parsed.at;
  showMentionMenu(parsed.query);
}

async function showMentionMenu(query) {
  let items;
  if (query.toLowerCase().startsWith('kb:')) {
    // @kb:term → search the knowledge base
    const term = query.slice(3);
    let hits = [];
    try { hits = await deck.kbSearch(term, state.activeId, 'default', 8); } catch { hits = []; }
    items = hits.map((h) => ({ name: h.title, dir: `kb · ${(h.tags || []).join(', ')}`, insert: `kb:${h.id}` }));
  } else {
    const files = await ensureFileIndex().catch(() => []);
    items = rankMentions(files, query, 8);
  }
  mentionMenuStore.items = items;
  mentionMenuStore.sel = 0;
  if (!items.length) { hideMentionMenu(); return; }
  mentionMenuStore.pos = menuPos(460);
  mentionMenuStore.open = true;
}

function moveMention(delta) {
  mentionMenuStore.sel = wrapIndex(mentionMenuStore.sel, delta, mentionMenuStore.items.length);
}

function chooseMention(i = mentionMenuStore.sel) {
  const it = mentionMenuStore.items[i];
  if (!it || mentionMenuStore.at < 0) { hideMentionMenu(); return; }
  const el = $('input');
  const { value, caret } = insertMention(composerStore.text, mentionMenuStore.at, el.selectionStart, it.insert);
  hideMentionMenu();
  setComposerText(value, caret);
}

function hideMentionMenu() {
  mentionMenuStore.items = [];
  mentionMenuStore.at = -1;
  mentionMenuStore.open = false;
}

// Autocomplete menu islands (Stage 9). Navigation/filling — above (stores),
// components only draw and call choose* on mouse click.
mount(SlashMenu, { target: $('slash-menu-mount'), props: { onChoose: (i) => chooseSlash(i) } });
mount(MentionMenu, { target: $('mention-menu-mount'), props: { onChoose: (i) => chooseMention(i) } });

async function stopActiveTurn() {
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

// "Agent is working" indicator — Svelte island (Stage C). Stop → interrupt the active session.
mount(ThinkingStrip, {
  target: $('thinking-mount'),
  props: { onStop: stopActiveTurn },
});

// --- Session commands dropdown ---
const cmdMenu = $('cmd-menu');
const cmdSearch = $('cmd-search');


// Header section buttons are popover anchors; the hub mechanics live in features/header-menus.
const sessionBtn = $('session-btn');
const toolsBtn = $('tools-btn');
const settingsMenu = $('settings-menu');
mount(SettingsPanel, { target: $('settings-mount') });
const integrationsMenu = $('integrations-menu');
const integrationsPanel = mount(IntegrationsPanel, { target: $('integrations-mount') });

// --- Background tasks (shell loops) ---
const tasksMenu = $('tasks-menu');
// Mount the background-tasks island: expanding a row loads output from outputFile, ⏹ cancels.
mount(BackgroundTasks, {
  target: $('tasks-mount'),
  props: {
    onStop: (taskId) => { if (state.activeId) stopTask(state.activeId, taskId); },
    loadOutput,
  },
});

// --- MCP servers (Svelte island McpPanel; refreshMcp = fetch→store + badge) ---
const mcpMenu = $('mcp-menu');

async function refreshMcp() {
  if (!state.activeId) return;
  setMenuScope('mcp-scope');
  const servers = await refreshServers(state.activeId);
  // menu badge: needs-auth is the most important
  const needsAuth = needsAuthCount(servers);
  const mcpItem = $('mcp-item');
  if (mcpItem) mcpItem.classList.toggle('attention', needsAuth > 0);
  const mb = $('mcp-badge');
  if (mb) { mb.textContent = needsAuth ? `${needsAuth}!` : ''; mb.hidden = needsAuth === 0; }
}

mount(McpPanel, {
  target: $('mcp-list-mount'),
  props: {
    onAuth: async (name) => {
      markMcpAuthPending(); // allow auto-opening the auth link from stderr
      addInfo(state.activeId, `Authenticating MCP "${name}" — the login page will open in your browser…`);
      await mcpReconnect(state.activeId, name);
      setTimeout(refreshMcp, 1500);
      setTimeout(refreshMcp, 5000); // second check after OAuth completes
    },
    onToggle: async (name, enable) => {
      await mcpToggle(state.activeId, name, enable);
      setTimeout(refreshMcp, 600);
    },
    onReconnect: async (name) => {
      await mcpReconnect(state.activeId, name);
      setTimeout(refreshMcp, 1000);
    },
  },
});

registerUiActions({ 'mcp:refresh': refreshMcp });

// --- Prompt library ---
const promptsMenu = $('prompts-menu');

mount(PromptsMenu, {
  target: $('prompts-list-mount'),
  props: {
    onInsert: (p) => { closeAllHeaderMenus(); insertPrompt(p); },
    onEdit: (p) => openPromptDialog(p),
    onImport: () => importPromptsFromGithub(),
  },
});


registerUiActions({ 'prompt:new': () => openPromptDialog(null) });

// --- Agents (system-prompt personas) ---
const agentsMenu = $('agents-menu');

mount(AgentsMenu, {
  target: $('agents-list-mount'),
  props: {
    onSelect: (id) => switchAgent(id),
    onEdit: (a) => openAgentDialog(a),
  },
});

registerUiActions({
  'agent:new': () => openAgentDialog(null),
  'agent:import': () => importAgentsFromGithub(),
});

// --- Knowledge Base (manager; list+form — KbModal island) ---
let kbEntries = [];      // current visible list (for the project)
let kbCollection = 'default'; // active collection in the manager

async function openKb() {
  kbStore.open = true;
  kbStore.search = '';
  kbStore.editing = null;
  await refreshKbCollections();
  await refreshKbList();
  setTimeout(() => $('kb-search').focus(), 50);
}

async function refreshKbCollections() {
  let cols = ['default'];
  try { cols = await deck.kbCollections(); } catch { /* */ }
  if (!cols.includes(kbCollection)) kbCollection = 'default';
  kbStore.collections = cols;
  kbStore.collection = kbCollection;
  kbStore.autoInject = kbAutoInjectOn();
}
function closeKb() { kbStore.open = false; }

async function refreshKbList(query) {
  const pid = state.activeId;
  if (query && query.trim()) {
    try { kbEntries = await deck.kbSearch(query, pid, kbCollection, 50); } catch { kbEntries = []; }
  } else {
    try { kbEntries = await deck.kbVisible(pid, kbCollection); } catch { kbEntries = []; }
    kbEntries.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  }
  kbStore.entries = kbEntries.slice(); // the KbModal island renders the list
}

async function selectKbEntry(id) {
  let e = null;
  try { e = await deck.kbGet(id, kbCollection); } catch { e = null; }
  if (!e) return;
  kbStore.editing = e; // the island will rebuild the form and highlight
}

function kbNew() {
  kbStore.editing = { id: null, scope: 'project', title: '', type: 'note', tags: [], body: '' };
}

// Saving the form from the island: add collection/projectId, write, refresh the list.
async function saveKbEntry(entry) {
  const full = {
    ...entry,
    collection: kbStore.editing?.collection || kbCollection,
    projectId: state.activeId,
  };
  let saved = null;
  try { saved = await deck.kbSave(full); } catch { /* */ }
  if (saved) {
    kbStore.editing = saved;
    await refreshKbList($('kb-search').value);
  }
}

async function deleteKb(id) {
  try { await deck.kbRemove(id, kbCollection); } catch { /* */ }
  kbStore.editing = null;
  await refreshKbList($('kb-search').value);
}

async function patchKbEntry(id) {
  const text = await promptText('Patch knowledge entry', {
    desc: 'Append Markdown to the selected KB entry. Ctrl+Enter saves.',
    placeholder: 'What changed?',
    okLabel: 'Patch',
    multiline: true,
  });
  if (!text) return;
  let saved = null;
  try {
    saved = await deck.kbPatch({ id, collection: kbCollection, body: text, mode: 'append', projectId: state.activeId });
  } catch { /* */ }
  if (saved) {
    await refreshKbList($('kb-search').value);
    await selectKbEntry(saved.id);
  }
}

mount(KbModal, {
  target: $('kb-body'),
  props: { onSelect: selectKbEntry, onSave: saveKbEntry, onPatch: patchKbEntry, onDelete: deleteKb },
});

// Launcher: the agent fans out (parallel subagents) to fill the knowledge base
async function buildKbFromTask() {
  if (!state.activeId) return;
  const s = sessionState(state.activeId);
  if (!s.running) { addInfo(state.activeId, 'Start a session first.'); return; }
  const task = await promptText('Build knowledge base from a task', {
    desc: 'Describe what to gather (the agent will fan out into parallel sub-agents and save findings to the KB)',
    placeholder: 'scan our GitLab MRs from the last year and profile each teammate’s review & comment style',
  });
  if (!task) return;
  const wAns = await promptText('Parallel workers', { desc: 'How many parallel sub-agents to fan out (1–30)', value: '10' });
  if (wAns === null) return;
  const n = Math.max(1, Math.min(30, parseInt(wAns, 10) || 8));
  closeKb();
  const prompt =
    `Build up the project knowledge base for this task:\n"${task}"\n\n` +
    'Approach:\n' +
    `1. Scope the work and split it into ~${n} INDEPENDENT chunks (e.g. per team member, per time window, or per batch of MRs).\n` +
    `2. **Fan out: run the chunks IN PARALLEL using sub-agents (the Task tool) — about ${n} concurrent workers.** Each sub-agent handles ONE chunk end to end.\n` +
    '3. Each worker gathers data via the most efficient source — prefer the GitLab API / `glab` CLI / `git log` over browser screenshots; use the embedded browser only if needed (you are already logged in).\n' +
    '4. Each worker PERSISTS results via the knowledge-base tools: call kb_search first to find an existing entry, then kb_save (create, or update by id). One entry per entity (e.g. type "person" per teammate), concise, well-tagged, with concrete evidence (MR ids, quotes).\n' +
    '5. Work incrementally — do not hold everything in context; save as you go.\n' +
    '6. When all workers finish, post a short summary of what was added/updated.\n\n' +
    'Be autonomous; keep each worker focused on its own chunk.';
  send(prompt, { label: `✨ Build KB: ${task.slice(0, 50)}` });
}

async function anonymizeKbCollection() {
  if (!state.activeId) return;
  const modeRaw = await promptText('Anonymize knowledge base', {
    desc: 'Mode: "team" keeps technical project/provider names; "public" also redacts project/provider names. This first runs as a preview.',
    value: 'team',
    placeholder: 'team or public',
    okLabel: 'Preview',
  });
  if (!modeRaw) return;
  const mode = modeRaw.trim().toLowerCase() === 'public' ? 'public' : 'team';
  let preview = null;
  try {
    preview = await deck.kbAnonymize(state.activeId, { collection: kbCollection, mode, apply: false });
  } catch (e) {
    await alertModal(`Failed to build anonymization preview: ${e?.message || e}`);
    return;
  }
  const sample = (preview.preview || []).slice(0, 8)
    .map((p) => `• ${p.titleBefore} → ${p.titleAfter} (${p.fields.join(', ')})`)
    .join('\n');
  const confirm = await promptText('Apply anonymization patches?', {
    desc: `Preview: ${preview.changed}/${preview.scanned} entries would change in "${kbCollection}" (${mode}).\nReplacements: ${JSON.stringify(preview.replacements)}\n\n${sample || 'No changes.'}\n\nType APPLY to rewrite entries and rebuild embeddings later.`,
    placeholder: 'APPLY',
    okLabel: 'Apply',
    multiline: true,
  });
  if ((confirm || '').trim() !== 'APPLY') return;
  let applied = null;
  try {
    applied = await deck.kbAnonymize(state.activeId, { collection: kbCollection, mode, apply: true });
  } catch (e) {
    await alertModal(`Failed to apply anonymization patches: ${e?.message || e}`);
    return;
  }
  await refreshKbList($('kb-search').value);
  if (kbStore.editing?.id) await selectKbEntry(kbStore.editing.id);
  await alertModal(`Applied anonymization patches: ${applied.changed}/${applied.scanned} entries. Embeddings were invalidated and will be rebuilt by Warm/search.`);
}

// --- Cluster view of a KB collection (visual: "what belongs to what") ---
const KB_TYPE_COLORS = ['#d97757', '#6a8caf', '#7fb069', '#b08a7f', '#8a7fb0', '#c2a35a', '#5aa3a0', '#c2738f'];
const _kbTypeColor = {};
function kbTypeColor(t) {
  if (!_kbTypeColor[t]) _kbTypeColor[t] = KB_TYPE_COLORS[Object.keys(_kbTypeColor).length % KB_TYPE_COLORS.length];
  return _kbTypeColor[t];
}
async function openKbClusters() {
  kbStore.graphStats = '';
  kbStore.graphError = '';
  kbStore.graphClusters = [];
  kbStore.graphLoading = true;
  kbStore.graphOpen = true;
  let g;
  try { g = await deck.kbClusters(state.activeId, kbCollection); }
  catch (e) {
    kbStore.graphLoading = false;
    kbStore.graphError = `Failed: ${String(e?.message || e)}`;
    return;
  }
  kbStore.graphLoading = false;
  if (!g.clusters.length) return;
  kbStore.graphStats = `${g.total} entries · ${g.clusters.length} groups · ${g.semantic ? 'by meaning' : 'by type'} (${kbCollection})`;
  kbStore.graphClusters = g.clusters.map((c) => ({
    ...c,
    entries: c.entries.map((e) => ({ ...e, color: kbTypeColor(e.type || 'note') })),
  }));
}
function closeKbGraph() { kbStore.graphOpen = false; }

async function warmKb() {
  const old = kbStore.warmLabel || 'Warm';
  kbStore.warmBusy = true; kbStore.warmLabel = 'Warming…';
  try {
    const r = await deck.kbWarm(state.activeId, kbCollection);
    kbStore.warmLabel = r && r.ok ? `${r.warmed}/${r.total}` : 'keyword-only';
  } catch { kbStore.warmLabel = 'failed'; }
  setTimeout(() => { kbStore.warmLabel = old; kbStore.warmBusy = false; }, 4000);
}

registerUiActions({
  'kb:close': closeKb,
  'kb:new': kbNew,
  'kb:build': buildKbFromTask,
  'kb:clusters': openKbClusters,
  'kb:anonymize': anonymizeKbCollection,
  'kb:warm': warmKb,
  'kbgraph:close': closeKbGraph,
  'kbgraph:select': (id) => { closeKbGraph(); selectKbEntry(id); },
  'kb:collection': (value) => {
    kbCollection = value;
    kbStore.collection = value;
    kbStore.editing = null;
    refreshKbList(kbStore.search);
  },
  'kb:autoInject': (checked) => {
    kbStore.autoInject = checked;
    localStorage.setItem('deck.kbAutoInject', checked ? 'on' : 'off');
  },
  'kb:search': (query) => {
    kbStore.search = query;
    refreshKbList(query);
  },
  'global:keydown': (e) => {
    if (e.key === 'Escape' && kbStore.graphOpen) closeKbGraph();
    if (e.key === 'Escape' && kbStore.open) closeKb();
  },
});

// --- Env: Skills / Hooks / Tools ---
const envMenu = $('env-menu');
let envTab = 'skills';

registerUiActions({
  'env:tab': (tab) => {
    envTab = tab;
    renderEnv();
  },
});

// Menu header "frame": shows which project the settings belong to.
function setMenuScope(elId) {
  const el = $(elId);
  if (!el) return;
  const p = activeProject();
  el.textContent = '';
  const ico = document.createElement('span');
  ico.className = 'scope-ico i-lucide-folder';
  const nm = document.createElement('span');
  nm.className = 'scope-name';
  nm.textContent = p ? p.name : 'No project';
  const tag = document.createElement('span');
  tag.className = 'scope-tag';
  tag.textContent = 'project';
  el.append(ico, nm, tag);
  if (p) el.title = p.dir;
}

// Loads the active tab data into envStore; the body is rendered by the EnvPanel island.
async function renderEnv() {
  setMenuScope('env-scope');
  const project = activeProject();
  envStore.tab = envTab;
  envStore.hasProject = !!project;
  if (!project) { envStore.loading = false; return; }
  const s = sessionState(state.activeId);

  if (envTab === 'tools') {
    envStore.tools = s.tools || [];
    envStore.loading = false;
    return;
  }

  envStore.loading = true;
  if (envTab === 'hooks') {
    try { envStore.hooks = await deck.envHooks(project.dir); } catch { envStore.hooks = []; }
  } else {
    let skills = [];
    try { skills = await deck.envSkills(project.dir); } catch { skills = []; }
    const known = new Set(skills.map((sk) => sk.name));
    envStore.skills = skills;
    envStore.initSkills = (s.skills || []).filter((n) => !known.has(n));
  }
  envStore.loading = false;
}

mount(EnvPanel, {
  target: $('env-body'),
  props: {
    onOpenSkill: (sk) => { envMenu.hidden = true; openFile(sk.path); },
    onSummarizeSkill: (sk) => {
      envMenu.hidden = true;
      send(`Read the skill at ${sk.dir} (SKILL.md and any referenced files / knowledge base) and give me a concise summary of what it does and when to use it.`);
    },
  },
});





// --- Context menu — shared/ui (ContextMenu); showContextMenu/promptMenu imported above ---

// Open a dropdown menu, anchoring it under the button (position:fixed + clamp to the window)


// --- "Open Project" folder browser — features/open-project (renders OpenProjectDialog) ---
mount(OpenProjectDialog, {
  target: document.body,
  props: {
    isProject: (path) => state.projects.some((p) => p.dir === path),
    onOpen: async (dir) => {
      const project = await deck.addProject(dir);
      if (project) { await refreshProjects(); selectProject(project.id); }
    },
  },
});
// #add-project / #search-btn clicks are wired in App.svelte (Svelte onclick).

mount(BranchPicker, { target: document.body }); // worktree branch picker (pickExistingBranch)
// Mount inside .deck-shell (dedicated div) so the design .menu tokens/styles resolve.
mount(ContextMenu, { target: document.getElementById('ctxmenu-mount') || document.body }); // generic context menu / promptMenu


// --- Excludes dialog — features/excludes (renders ExcludesDialog) ---
mount(ExcludesDialog, {
  target: document.body,
  props: {
    onRestore: async (rel) => {
      const pid = excludesStore.projectId;
      const project = state.projects.find((p) => p.id === pid);
      await deck.updateProject(pid, { excludes: (project?.excludes || []).filter((x) => x !== rel) });
      await refreshProjects();
      setExcludes(state.projects.find((p) => p.id === pid)?.excludes || []);
      if (state.activeId === pid) renderTreeRoot(activeProject());
    },
  },
});
registerUiActions({
  'excludes:open': () => {
    const p = activeProject();
    if (p) openExcludes(p.id, p.excludes);
  },
});

// --- File search (Ctrl+P) — features/filesearch (renders FileSearch) ---
configureFileSearch({
  loadFiles: () => ensureFileIndex(),
  loadRecent: () => {
    const root = activeProject()?.dir;
    return root ? recentViewerFiles(root) : [];
  },
  searchText: (q) => { const p = activeProject(); return p ? deck.searchContent(p.dir, q) : Promise.resolve([]); },
  onOpen: (rel, line) => { const p = activeProject(); if (p) openFile(`${p.dir}/${rel}`, line); },
});

registerUiActions({
  'global:keydown': (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.code === 'KeyK') {
      e.preventDefault();
      togglePalette();
    } else if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.code === 'KeyP') {
      e.preventDefault();
      if (state.activeId) openFileSearch('all');
    } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.code === 'KeyF') {
      e.preventDefault();
      if (state.activeId) openFileSearch('text');
    }
  },
});

// --- Embedded browser (controlled by the agent) ---
// 🤖 Run & drive: the agent starts the app itself and opens it in the browser
const RUN_PROMPT = [
  'Start this project and open it in the embedded browser. Be autonomous and figure things out from the project itself; work normally and report clearly (no need to be terse) — just don\'t dump giant verification walls.',
  '',
  '1. Figure out from the project itself how to run it (README, CLAUDE.md/AGENTS.md, package.json, Makefile, docker-compose, .env). Determine the exact local URL and PORT.',
  '2. If it is a git worktree (branch != main), ports are usually SHIFTED to avoid colliding with the main checkout — read the real ports from .env/config for THIS worktree, do not assume defaults.',
  '3. If it is already running, do NOT restart it — just find the URL. Otherwise start DB → migrations → backend → frontend as BACKGROUND tasks.',
  '4. As soon as it serves, YOU open it: call browser_navigate to that URL, then browser_screenshot once. If browser_navigate is temporarily unavailable, wait 2s and retry up to 3 times.',
  '5. Briefly report the URL and ports you used, then stand by for further instructions (work normally from here on).',
].join('\n');

function runProject() {
  if (!state.activeId) return;
  if (!sessionState(state.activeId).running) return;
  toggleBrowser(true);
  void send(RUN_PROMPT, { label: '▶ Starting project & opening in browser…' });
}

registerUiActions({
  'project:run': runProject,
  'project:qa': () => startProjectQa(state.activeId),
  'project:qa-feature': () => startProjectQa(state.activeId, { saveTests: true }),
  'project:document-features': () => documentProjectFeatures(activeProject()),
  'agent:open': () => openRichPanel(agentsMenu, toolsBtn, () => renderAgentsMenu()),
  'git:summary': () => summarizeChanges(),
});

function registerHeaderMenuActions() {
  registerHeaderActions({
    commands: () => openRichPanel(cmdMenu, sessionBtn, () => {
      commandMenuStore.search = '';
      renderCommandMenu();
      cmdSearch.focus();
    }),
    compact: () => { closeAllHeaderMenus(); if (state.activeId) { addInfo(state.activeId, 'Running /compact…'); send('/compact'); } },
    perm: () => togglePermMode(),
    tasks: () => openRichPanel(tasksMenu, sessionBtn, () => { if (state.activeId) renderTasks(sessionState(state.activeId)); }),
    mcp: () => openRichPanel(mcpMenu, toolsBtn, () => refreshMcp()),
    env: () => openRichPanel(envMenu, toolsBtn, () => renderEnv()),
    prompts: () => openRichPanel(promptsMenu, toolsBtn, () => renderPromptsMenu()),
    agents: () => openRichPanel(agentsMenu, toolsBtn, () => renderAgentsMenu()),
    kb: () => { closeAllHeaderMenus(); openKb(); },
    depgraph: () => { closeAllHeaderMenus(); openDepGraph(); },
    changemap: () => { closeAllHeaderMenus(); openChangeMap(); },
    integrations: () => openRichPanel(integrationsMenu, toolsBtn, () => integrationsPanel.refresh()),
    settings: () => openRichPanel(settingsMenu, toolsBtn),
    terminal: () => { closeAllHeaderMenus(); toggleTerminal(); },
    browser: () => { closeAllHeaderMenus(); toggleBrowser(); },
  });
}

registerHeaderMenuActions();

if (deck.onMonitorDispatch) {
  deck.onMonitorDispatch((tasks = []) => {
    for (const task of tasks) void dispatchMonitorTask(task);
  });
}

// An extension opens a project and starts its session (see main/extensions.js).
if (deck.onSessionHandoff) {
  deck.onSessionHandoff(async ({ project, startPrompt, systemPrompt } = {}) => {
    if (!project?.id) return;
    const existing = state.projects.find((item) => item.id === project.id);
    if (existing) Object.assign(existing, project);
    else state.projects.push(project);
    await refreshProjects();
    selectProject(project.id);

    const s = sessionState(project.id);
    await new Promise((resolve) => setTimeout(resolve, 250));
    if (state.activeId !== project.id) return;
    if (!s.running) {
      const { resumed } = await deck.startSession(project.id, { resume: true, systemPrompt: systemPrompt || activeAgentBody(project) });
      s.running = true;
      void dispatchNextQueued(project.id);
      addInfo(project.id, resumed ? 'Session resumed - extension handoff' : 'New session started - extension handoff');
    }
    if (startPrompt) await send(startPrompt, { label: 'Extension handoff' });
  });
}

// --- Startup: open the last project ---
(async () => {
  const grabSel = (ed) => { const model = ed.getModel(); const sel = ed.getSelection(); let symbol = model.getValueInRange(sel).trim(); if (!symbol) { const w = model.getWordAtPosition(sel.getPosition()); symbol = w ? w.word : ''; } return symbol; };
  initViewer({ editorActions: [
    (m, getVF, getAT) => ({ id: 'deck.traceSymbol', label: '🔭 Trace & diagram (fast)', contextMenuGroupId: 'navigation', contextMenuOrder: 1.5, run: (ed) => { const sym = grabSel(ed); if (sym) traceSymbol(sym, getVF()?.path || getAT(), false, false); } }),
    (m, getVF, getAT) => ({ id: 'deck.traceSymbolDeep', label: '🔬 Deep trace & diagram (agent, thorough)', contextMenuGroupId: 'navigation', contextMenuOrder: 1.6, run: (ed) => { const sym = grabSel(ed); if (sym) traceSymbol(sym, getVF()?.path || getAT(), true, true); } }),
    (m, getVF, getAT) => ({ id: 'deck.askAboutSelection', label: '💬 Ask a custom prompt about this…', contextMenuGroupId: 'navigation', contextMenuOrder: 1.7, run: (ed) => { const sel = grabSel(ed); if (sel) askAboutSelection(sel, getVF()?.path || getAT()); } }),
  ] });
  initGit();
  initDiff();
  initDiagram();
  setMermaidRenderer(renderMermaidIn);
  loadPrompts(); // prompt library
  loadAgents(); // agent library
  initComposer();
  initProjects();
  initFileTree({ togglePin, refreshProjects });
  const lastOpenedId = await refreshProjects();
  if (lastOpenedId && state.projects.some((p) => p.id === lastOpenedId)) {
    selectProject(lastOpenedId);
  }
  initBrowser();
  initTerminal();
  initModelPicker();
  initEnginePicker();
  initColumnResize();
  initCommandMenu({ activeAgentBody, agentById });
  registerHeaderMenuActions();
  autoLinkWorktrees(); // attach existing worktrees under their main
})();

// --- JS-widget theming (Monaco/xterm/mermaid/hljs don't read CSS vars) ---
// Each widget registers its own re-skinner with shared/theme; the registry fans out
// on theme change and applies the current theme immediately on registration (errors
// per themer are isolated by the registry, so no per-call try/catch needed here).
registerWidgetThemer((resolved) => {
  // highlight.js — toggle the linked stylesheet (dark/light)
  const d = $('hljs-dark'); const l = $('hljs-light');
  if (d) d.disabled = resolved !== 'dark';
  if (l) l.disabled = resolved !== 'light';
});
