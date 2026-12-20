// File viewer (Monaco) + project-wide code navigation. Thin imperative adapter over the
// Monaco editor (lazy ESM) — legitimately touches the DOM. Cross-feature calls (refreshChanges)
// use runtime ESM circular imports. initViewer() wires DOM + themer after the shell mounts.
import deck from '../../shared/ipc/deck.js';
import { mount } from 'svelte';
import { state, sessionState, activeProject } from '../../entities/session/session.js';
import { addInfo } from '../chat/ledger.js';
import { refreshChanges } from '../git/git.js';
import { codeNav } from '../code-nav/model.svelte.js';
import { isDeclarationLine } from '../../lib/symbol-defs.js';
import { registerWidgetThemer } from '../../shared/theme/index.js';
import { layout } from '../layout/model.svelte.js';
import { viewerStore } from './model.svelte.js';
import CodeNavPopover from '../code-nav/CodeNavPopover.svelte';
import { breakpointProblemForLine } from '../../../shared/debug-breakpoints.js';
import { formatFileSize } from '../../../shared/file-types.js';

const $ = (id) => document.getElementById(id);
const RECENT_FILES_KEY = 'deck.viewerRecentFiles';
const RECENT_FILES_CAP = 30;

function loadRecentFiles() {
  try {
    const value = JSON.parse(localStorage.getItem(RECENT_FILES_KEY) || '[]');
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

function rememberRecentFile(filePath) {
  const next = [filePath, ...loadRecentFiles().filter((path) => path !== filePath)].slice(0, RECENT_FILES_CAP);
  try { localStorage.setItem(RECENT_FILES_KEY, JSON.stringify(next)); } catch { /* best effort */ }
}

export function recentViewerFiles(projectDir) {
  const prefix = `${String(projectDir || '').replace(/\/$/, '')}/`;
  if (prefix === '/') return [];
  return loadRecentFiles()
    .filter((path) => path.startsWith(prefix))
    .map((path) => path.slice(prefix.length));
}

const LANG_BY_EXT = {
  js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascript',
  ts: 'typescript', tsx: 'typescript', mts: 'typescript',
  json: 'json', css: 'css', scss: 'scss', less: 'less',
  html: 'xml', htm: 'xml', xml: 'xml', svg: 'xml', vue: 'xml',
  md: 'markdown', markdown: 'markdown',
  py: 'python', rb: 'ruby', go: 'go', rs: 'rust', java: 'java', kt: 'kotlin',
  c: 'c', h: 'c', cpp: 'cpp', hpp: 'cpp', cs: 'csharp', php: 'php', swift: 'swift',
  sh: 'bash', bash: 'bash', zsh: 'bash', fish: 'bash',
  yml: 'yaml', yaml: 'yaml', toml: 'ini', ini: 'ini', conf: 'ini', env: 'ini',
  sql: 'sql', graphql: 'graphql', proto: 'protobuf', dockerfile: 'dockerfile',
  lua: 'lua', r: 'r', dart: 'dart', ex: 'elixir', exs: 'elixir',
};

export function detectLanguage(filePath) {
  const name = filePath.split('/').pop().toLowerCase();
  if (name === 'dockerfile') return 'dockerfile';
  if (name === 'makefile') return 'makefile';
  const ext = name.includes('.') ? name.split('.').pop() : '';
  return LANG_BY_EXT[ext] || null;
}

export let viewerFile = null; // { path, content, dirty }
let autoSaveTimer = null;
let monacoEditor = null;
let monaco = null;
let monacoLoading = null;
let lintTimer = null;
let extraEditorActions = []; // injected by initViewer (trace/ask actions live in app.js)
let debugEventsBound = false;
let editorBreakpoints = [];
let breakpointDecorationIds = [];

// Persist the project's open tabs (memory + disk).
export function saveViewerState(projectId) {
  if (!projectId) return;
  const s = sessionState(projectId);
  s.openTabs = viewerStore.tabs.slice();
  s.activeTab = viewerStore.activeTab;
  const proj = state.projects.find((p) => p.id === projectId);
  if (proj) {
    proj.openTabs = s.openTabs;
    proj.activeTab = s.activeTab;
    deck.updateProject(projectId, { openTabs: s.openTabs, activeTab: s.activeTab });
  }
}

// Restore the open files when switching to a project.
export function restoreViewer(s, project) {
  const tabs = (s.openTabs && s.openTabs.length ? s.openTabs : project.openTabs) || [];
  const act = s.activeTab || project.activeTab;
  if (tabs.length) {
    viewerStore.tabs = tabs.slice();
    const target = act && viewerStore.tabs.includes(act) ? act : viewerStore.tabs[viewerStore.tabs.length - 1];
    openFile(target).catch(() => closeViewer()); // the file may have been deleted
  } else {
    closeViewer();
  }
}

// Tabs are rendered by ViewerColumn.svelte from viewerStore; here only the logic.
export function closeTab(path) {
  const i = viewerStore.tabs.indexOf(path);
  if (i < 0) return;
  viewerStore.tabs.splice(i, 1);
  if (viewerStore.activeTab === path) {
    const next = viewerStore.tabs[i] || viewerStore.tabs[i - 1];
    if (next) openFile(next);
    else { viewerStore.activeTab = null; closeViewer(); saveViewerState(state.activeId); }
  } else {
    saveViewerState(state.activeId); // tabs re-render reactively
  }
}

function setSaveStatus(text) { viewerStore.saveStatus = text || ''; }

function monacoLanguage(filePath) {
  const lang = detectLanguage(filePath);
  const remap = { bash: 'shell' };
  return lang ? (remap[lang] || lang) : 'plaintext';
}

// Load Monaco via ESM lazily — a separate chunk on first file open. Workers are stubbed
// (render/highlight on main thread): no heavy TS service / false "Cannot find module".
function loadMonaco() {
  if (monaco) return Promise.resolve(monaco);
  if (!monacoLoading) {
    self.MonacoEnvironment = {
      getWorker: () => ({ postMessage() {}, addEventListener() {}, removeEventListener() {}, terminate() {} }),
    };
    monacoLoading = import('monaco-editor').then((m) => { monaco = m; return m; });
  }
  return monacoLoading;
}

// Create the editor once; cb runs when Monaco is ready.
function ensureMonaco(cb) {
  loadMonaco().then(() => {
    if (!monaco.editor.__deckTheme) {
      monaco.editor.defineTheme('deck-dark', {
        base: 'vs-dark', inherit: true, rules: [],
        colors: { 'editor.background': '#1a1814', 'editorGutter.background': '#1a1814' },
      });
      monaco.editor.defineTheme('deck-light', {
        base: 'vs', inherit: true, rules: [],
        colors: { 'editor.background': '#ffffff', 'editorGutter.background': '#ffffff' },
      });
      monaco.editor.__deckTheme = true;
    }
    if (!monacoEditor) {
      monacoEditor = monaco.editor.create($('viewer-editor'), {
        value: '',
        language: 'plaintext',
        theme: 'deck-' + (document.documentElement.dataset.theme || 'dark'),
        automaticLayout: true,
        fontSize: 12.5,
        glyphMargin: true,
        lineNumbers: 'on',
        fontFamily: "'JetBrains Mono', 'Fira Code', monospace",
        minimap: { enabled: false },
        scrollBeyondLastLine: false,
        tabSize: 2,
        renderWhitespace: 'selection',
      });
      monacoEditor.onDidChangeModelContent(() => {
        if (viewerFile) { viewerFile.dirty = true; scheduleAutoSave(); scheduleLint(); }
      });
      monacoEditor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
        clearTimeout(autoSaveTimer); autoSave();
      });
      // Editor context actions injected by the host (trace/ask — they live in app.js).
      for (const a of extraEditorActions) monacoEditor.addAction(a(monaco, () => viewerFile, () => viewerStore.activeTab));
      setupCodeNav(); // go-to-definition / find-references / Ctrl-click (via deck.refsFind)
      setupDebugBreakpoints();
    }
    bindDebugEvents();
    cb();
  });
}

// Custom code navigation without a TS worker. Definition/references via deck.refsFind
// (ripgrep), opened through our openFile + popup — Monaco standalone won't open files itself.
const relToAbs = (dir, file) => `${dir}/${String(file).replace(/^\.\//, '')}`;

function wordAt(ed, position) {
  const model = ed.getModel();
  if (!model) return '';
  const w = model.getWordAtPosition(position || ed.getPosition());
  return w ? w.word : '';
}

function coordsFor(ed, position) {
  try {
    const node = ed.getDomNode();
    const vp = ed.getScrolledVisiblePosition(position || ed.getPosition());
    const r = node.getBoundingClientRect();
    return { x: r.left + (vp?.left ?? 40) + 8, y: r.top + (vp?.top ?? 40) + 20 };
  } catch { return { x: 280, y: 200 }; }
}

function pickRef(dir, list, x, y, title) {
  if (!list.length) return;
  if (list.length === 1) { openFile(relToAbs(dir, list[0].file), list[0].line); return; }
  codeNav.items = list.slice(0, 60).map((r) => ({
    file: r.file, line: r.line, text: (r.text || '').trim(), abs: relToAbs(dir, r.file),
  }));
  codeNav.title = title || `${list.length} results`;
  codeNav.x = x; codeNav.y = y;
  codeNav.open = true;
}

async function refsFor(dir, sym) {
  try { return (await deck.refsFind(dir, sym)) || []; } catch { return []; }
}

async function gotoDefinition(ed) {
  const dir = activeProject()?.dir;
  const sym = wordAt(ed);
  if (!dir || sym.length < 2) return;
  const refs = await refsFor(dir, sym);
  if (!refs.length) { if (state.activeId) addInfo(state.activeId, `No matches for "${sym}"`); return; }
  const decls = refs.filter((r) => isDeclarationLine(r.text, sym, ed.getModel().getLanguageId()));
  const { x, y } = coordsFor(ed);
  pickRef(dir, decls.length ? decls : refs, x, y, `Definition of "${sym}"`);
}

async function findReferences(ed) {
  const dir = activeProject()?.dir;
  const sym = wordAt(ed);
  if (!dir || sym.length < 2) return;
  const refs = await refsFor(dir, sym);
  if (!refs.length) { if (state.activeId) addInfo(state.activeId, `No references to "${sym}"`); return; }
  const { x, y } = coordsFor(ed);
  pickRef(dir, refs, x, y, `References to "${sym}"`);
}

async function navigateSymbolAt(ed, position, x, y) {
  const dir = activeProject()?.dir;
  const model = ed.getModel();
  const sym = wordAt(ed, position);
  if (!dir || !model || sym.length < 2) return;
  const langId = model.getLanguageId();
  const onDecl = isDeclarationLine(model.getLineContent(position.lineNumber), sym, langId);
  const refs = await refsFor(dir, sym);
  if (!refs.length) { if (state.activeId) addInfo(state.activeId, `No matches for "${sym}"`); return; }

  let list;
  if (onDecl) {
    list = refs.filter((r) => !isDeclarationLine(r.text, sym, langId)); // calls
    if (!list.length) list = refs;
  } else {
    const decls = refs.filter((r) => isDeclarationLine(r.text, sym, langId)); // declaration
    list = decls.length ? decls : refs;
  }
  list = list.filter((r) => !(relToAbs(dir, r.file) === viewerFile?.path && r.line === position.lineNumber));
  pickRef(dir, list, x, y, onDecl ? `Calls of "${sym}"` : `Definition of "${sym}"`);
}

function setupCodeNav() {
  if (!monacoEditor || !monaco) return;
  monacoEditor.onMouseDown((e) => {
    const ev = e.event;
    if (!(ev.ctrlKey || ev.metaKey)) return;
    if (e.target?.type !== monaco.editor.MouseTargetType.CONTENT_TEXT) return;
    if (!wordAt(monacoEditor, e.target.position)) return;
    ev.preventDefault?.(); ev.stopPropagation?.();
    const be = ev.browserEvent || ev;
    navigateSymbolAt(monacoEditor, e.target.position, be.clientX, be.clientY);
  });
  monacoEditor.addAction({
    id: 'deck.gotoDefinition',
    label: '➡ Go to Definition (project-wide)',
    keybindings: [monaco.KeyCode.F12],
    contextMenuGroupId: 'navigation', contextMenuOrder: 1.1,
    run: (ed) => gotoDefinition(ed),
  });
  monacoEditor.addAction({
    id: 'deck.findReferences',
    label: '🔎 Find References (project-wide)',
    keybindings: [monaco.KeyMod.Shift | monaco.KeyCode.F12],
    contextMenuGroupId: 'navigation', contextMenuOrder: 1.2,
    run: (ed) => findReferences(ed),
  });
}

function normPath(path) {
  return String(path || '').replace(/\\/g, '/');
}

function bpFileMatches(bp, filePath) {
  const file = normPath(filePath);
  const bpFile = normPath(bp?.file);
  if (!file || !bpFile) return false;
  if (bpFile === file) return true;
  const dir = normPath(activeProject()?.dir);
  return !!dir && normPath(`${dir}/${bpFile}`) === file;
}

function currentFileBreakpoints() {
  if (!viewerFile?.path) return [];
  return editorBreakpoints.filter((bp) => bpFileMatches(bp, viewerFile.path));
}

function editorBreakpointLineProblem(lineNumber) {
  const model = monacoEditor?.getModel?.();
  if (!model) return '';
  return breakpointProblemForLine({
    getLine: (n) => model.getLineContent(n),
    lineNumber,
    filePath: viewerFile?.path || '',
  });
}

function renderBreakpointDecorations() {
  if (!monacoEditor || !monaco) return;
  const model = monacoEditor.getModel();
  if (!model) return;
  const lineCount = model.getLineCount();
  const decorations = currentFileBreakpoints()
    .filter((bp) => Number(bp.line) >= 1 && Number(bp.line) <= lineCount)
    .map((bp) => ({
      range: new monaco.Range(Number(bp.line), 1, Number(bp.line), 1),
      options: {
        glyphMarginClassName: bp.verified === false ? 'deck-breakpoint-glyph unverified' : 'deck-breakpoint-glyph',
        glyphMarginHoverMessage: { value: bp.verified === false ? (bp.message || 'Unverified breakpoint') : 'Breakpoint' },
        lineDecorationsClassName: 'deck-breakpoint-line',
      },
    }));
  breakpointDecorationIds = monacoEditor.deltaDecorations(breakpointDecorationIds, decorations);
}

async function refreshDebugBreakpoints() {
  const projectId = state.activeId;
  if (!projectId) {
    editorBreakpoints = [];
    renderBreakpointDecorations();
    return;
  }
  try {
    const snapshot = await deck.debugSnapshot(projectId);
    editorBreakpoints = snapshot?.breakpoints || [];
  } catch {
    editorBreakpoints = [];
  }
  renderBreakpointDecorations();
}

async function toggleBreakpointAt(lineNumber) {
  const projectId = state.activeId;
  const line = Number(lineNumber || 0);
  if (!projectId || !viewerFile?.path || !line) return;
  const problem = editorBreakpointLineProblem(line);
  if (problem) {
    addInfo(projectId, `No breakpoint on line ${line}: ${problem}.`);
    return;
  }
  let snapshot = null;
  try {
    snapshot = await deck.debugSnapshot(projectId);
  } catch {
    snapshot = null;
  }
  if (!snapshot) {
    addInfo(projectId, 'Start a Debug session first, then click the editor gutter to toggle breakpoints.');
    return;
  }
  editorBreakpoints = snapshot.breakpoints || [];
  const existing = editorBreakpoints.find((bp) => bpFileMatches(bp, viewerFile.path) && Number(bp.line) === line);
  try {
    if (existing?.id) await deck.debugRemoveBreakpoint(projectId, existing.id);
    else await deck.debugSetBreakpoint(projectId, viewerFile.path, line);
    await refreshDebugBreakpoints();
  } catch (e) {
    addInfo(projectId, `Breakpoint failed: ${e?.message || e}`);
  }
}

function setupDebugBreakpoints() {
  if (!monacoEditor || !monaco) return;
  monacoEditor.onMouseDown((e) => {
    const types = monaco.editor.MouseTargetType;
    const targetType = e.target?.type;
    const isGutter = targetType === types.GUTTER_GLYPH_MARGIN
      || targetType === types.GUTTER_LINE_NUMBERS
      || targetType === types.GUTTER_LINE_DECORATIONS;
    const line = e.target?.position?.lineNumber
      || e.target?.detail?.lineNumber
      || e.target?.range?.startLineNumber;
    if (!isGutter || !line || !viewerFile?.path) return;
    const ev = e.event;
    ev.preventDefault?.();
    ev.stopPropagation?.();
    toggleBreakpointAt(line);
  });
  monacoEditor.addAction({
    id: 'deck.toggleBreakpoint',
    label: 'Toggle Breakpoint',
    keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.F8],
    contextMenuGroupId: 'navigation',
    contextMenuOrder: 1.3,
    run: (ed) => {
      const line = ed.getPosition()?.lineNumber;
      if (line) toggleBreakpointAt(line);
    },
  });
}

function bindDebugEvents() {
  if (debugEventsBound || !deck.onDebugEvent) return;
  debugEventsBound = true;
  deck.onDebugEvent((projectId, event) => {
    if (projectId !== null && projectId !== state.activeId) return;
    if (event?.type === 'breakpoint' || event?.type === 'state' || event?.type === 'disconnect') {
      refreshDebugBreakpoints();
    }
  });
}

export async function openFile(filePath, gotoLine) {
  if (viewerFile?.dirty) { clearTimeout(autoSaveTimer); await autoSave(); } // don't lose prior edits
  const result = await deck.readFile(filePath);
  layout.viewer = true;
  if (!viewerStore.tabs.includes(filePath)) viewerStore.tabs.push(filePath);
  if (viewerStore.tabs.length > 12) viewerStore.tabs = viewerStore.tabs.slice(-12);
  viewerStore.activeTab = filePath;
  rememberRecentFile(filePath);
  saveViewerState(state.activeId);
  viewerStore.path = filePath;

  if (result.kind !== 'text' || result.tooLarge || result.binary) {
    viewerFile = null;
    const mode = result.tooLarge || result.binary ? 'binary' : result.kind;
    viewerStore.mode = mode;
    viewerStore.preview = mode === 'binary' ? null : {
      name: result.name || filePath.slice(filePath.lastIndexOf('/') + 1),
      path: filePath,
      kind: result.kind,
      mediaType: result.mimeType || 'application/octet-stream',
      data: result.data || '',
      size: result.size || 0,
    };
    viewerStore.binary = {
      name: result.name || filePath.slice(filePath.lastIndexOf('/') + 1),
      meta: result.tooLarge
        ? `Too large to preview · ${formatFileSize(result.size)}`
        : `Preview is not available · ${formatFileSize(result.size)}`,
      tooLarge: !!result.tooLarge,
      path: filePath,
    };
    setSaveStatus('');
    return;
  }

  viewerFile = { path: filePath, content: result.content, dirty: false };
  viewerStore.mode = 'editor';
  viewerStore.preview = null;
  viewerStore.binary = null;
  ensureMonaco(() => {
    monaco.editor.setModelLanguage(monacoEditor.getModel(), monacoLanguage(filePath));
    if (monacoEditor.getValue() !== result.content) monacoEditor.setValue(result.content);
    setSaveStatus('✓ Saved');
    if (gotoLine) {
      monacoEditor.revealLineInCenter(gotoLine);
      monacoEditor.setPosition({ lineNumber: gotoLine, column: 1 });
    }
    monacoEditor.focus();
    setTimeout(() => monacoEditor.layout(), 0);
    refreshDebugBreakpoints();
    lintCurrent();
  });
}

async function lintCurrent() {
  if (!viewerFile || !monacoEditor || !monaco) return;
  const path = viewerFile.path;
  const content = monacoEditor.getValue();
  let markers = [];
  try { markers = await deck.lintFile(activeProject()?.dir || '', path, content); } catch { markers = []; }
  if (!monacoEditor || viewerFile?.path !== path) return; // file switched meanwhile
  monaco.editor.setModelMarkers(monacoEditor.getModel(), 'deck-lint', (markers || []).map((m) => ({
    startLineNumber: m.line, startColumn: m.column,
    endLineNumber: m.endLine, endColumn: m.endColumn,
    message: m.message,
    severity: m.severity === 'error' ? monaco.MarkerSeverity.Error : monaco.MarkerSeverity.Warning,
    source: m.source,
  })));
}
function scheduleLint() { clearTimeout(lintTimer); lintTimer = setTimeout(lintCurrent, 700); }

async function autoSave() {
  if (!viewerFile || !monacoEditor) return;
  const newContent = monacoEditor.getValue();
  if (newContent === viewerFile.content) { setSaveStatus('✓ Saved'); return; }
  setSaveStatus('… Saving');
  await deck.writeFile(viewerFile.path, newContent);
  viewerFile.content = newContent;
  viewerFile.dirty = false;
  setSaveStatus('✓ Saved');
  if (state.activeId) refreshChanges(activeProject());
}

function scheduleAutoSave() {
  setSaveStatus('● Unsaved');
  clearTimeout(autoSaveTimer);
  autoSaveTimer = setTimeout(autoSave, 600);
}

export function closeViewer() {
  clearTimeout(autoSaveTimer);
  if (viewerFile?.dirty) autoSave(); // don't lose the last edits
  layout.viewer = false;
  viewerStore.mode = 'editor';
  viewerStore.saveStatus = '';
  viewerStore.tabs = [];
  viewerStore.activeTab = null;
  viewerStore.preview = null;
  viewerStore.binary = null;
  viewerFile = null;
}

// Close + persist (bound to ViewerColumn's close button).
export function closeViewerSaved() { closeViewer(); saveViewerState(state.activeId); }

// Open a binary/too-large file in the OS default app (binfile button).
export function openInDefaultApp(path) { return deck.openExternal(path); }

// Wire the viewer once at boot: code-nav popup, Monaco themer, injected editor actions.
// opts.editorActions: array of (monaco, getViewerFile, getActiveTab) => actionDef (trace/ask).
export function initViewer(opts = {}) {
  extraEditorActions = opts.editorActions || [];
  mount(CodeNavPopover, { target: document.body, props: { onPick: (it) => openFile(it.abs, it.line) } });
  registerWidgetThemer((resolved) => {
    if (monaco && monaco.editor && monaco.editor.__deckTheme) monaco.editor.setTheme('deck-' + resolved);
  });
}
