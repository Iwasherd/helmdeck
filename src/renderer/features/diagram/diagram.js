// Mermaid diagrams as an interactive widget. In chat we draw the diagram inline in a card;
// the source + node->code map live in an in-memory registry (self-cleaning, no temp
// files). The SVG canvas and pan/zoom are a vendor adapter (imperative on
// #diagram-canvas/#diagram-stage); the modal chrome, change-notes, and node popover
// are reactive Svelte driven by diagramStore.
import { state } from '../../entities/session/session.js';
import { parseNodemap } from '../../lib/nodemap.js';
import { zoomAt, fitOffset } from '../../lib/pan-zoom.js';
import { registerWidgetThemer } from '../../shared/theme/index.js';
import { send } from '../composer/composer.js';
import { diagramStore } from './model.svelte.js';

const $ = (id) => document.getElementById(id);

let mermaidReady = false;
let mermaidSeq = 0;
const diagramRegistry = new Map(); // id -> { source, nodemap, comments, title }
let currentDiagramId = null;
let npTarget = null;
let dgScale = 1, dgTx = 0, dgTy = 0;

const isLight = () => document.documentElement.dataset.theme === 'light';

// Same look as chat widgets (features/chat/widgets.js): dark boxes, thin borders, muted arrows.
const FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, sans-serif';
const DARK_VARS = {
  background: '#111418', primaryColor: '#0b0d10', primaryBorderColor: '#2a2f37', primaryTextColor: '#f2f4f7',
  secondaryColor: '#16244a', secondaryBorderColor: '#3b6cf0', secondaryTextColor: '#f2f4f7',
  tertiaryColor: '#1a1e24', tertiaryBorderColor: '#2a2f37', tertiaryTextColor: '#f2f4f7',
  lineColor: '#9aa3ae', textColor: '#f2f4f7', edgeLabelBackground: '#1a1e24',
  clusterBkg: '#111418', clusterBorder: '#2a2f37', titleColor: '#f2f4f7',
  actorBkg: '#0b0d10', actorBorder: '#2a2f37', actorTextColor: '#f2f4f7', actorLineColor: '#2a2f37',
  signalColor: '#9aa3ae', signalTextColor: '#f2f4f7', labelBoxBkgColor: '#1a1e24', labelBoxBorderColor: '#2a2f37',
  noteBkgColor: '#1a1e24', noteBorderColor: '#2a2f37', noteTextColor: '#f2f4f7',
  activationBkgColor: '#16244a', activationBorderColor: '#3b6cf0',
};
const LIGHT_VARS = {
  ...DARK_VARS,
  background: '#f6f7f9', primaryColor: '#ffffff', primaryBorderColor: '#d9dee5', primaryTextColor: '#14171c',
  secondaryColor: '#e3ebff', secondaryBorderColor: '#2f5fe0', secondaryTextColor: '#14171c',
  tertiaryColor: '#eceff3', tertiaryBorderColor: '#d9dee5', tertiaryTextColor: '#14171c',
  lineColor: '#5d6672', textColor: '#14171c', edgeLabelBackground: '#eceff3',
  clusterBkg: '#f6f7f9', clusterBorder: '#d9dee5', titleColor: '#14171c',
  actorBkg: '#ffffff', actorBorder: '#d9dee5', actorTextColor: '#14171c', actorLineColor: '#d9dee5',
  signalColor: '#5d6672', signalTextColor: '#14171c', labelBoxBkgColor: '#eceff3', labelBoxBorderColor: '#d9dee5',
  noteBkgColor: '#eceff3', noteBorderColor: '#d9dee5', noteTextColor: '#14171c',
  activationBkgColor: '#e3ebff', activationBorderColor: '#2f5fe0',
};
const THEME_CSS = '.node rect, .node polygon, .cluster rect, rect.actor, rect.note { rx: 10px; ry: 10px; }';

function ensureMermaid() {
  if (mermaidReady || typeof mermaid === 'undefined') return;
  try {
    mermaid.initialize({
      startOnLoad: false,
      theme: 'base',
      themeVariables: { ...(isLight() ? LIGHT_VARS : DARK_VARS), fontFamily: FONT, fontSize: '14px' },
      themeCSS: THEME_CSS,
      securityLevel: 'strict',
      fontFamily: FONT,
      // Emit the SVG at its natural pixel size (no max-width:100% that shrinks it); our pan/zoom
      // fits it to the stage so even dense diagrams stay readable.
      flowchart: { useMaxWidth: false, htmlLabels: true },
      sequence: { useMaxWidth: false },
    });
    mermaidReady = true;
  } catch { /* ignore */ }
}

// The diagram title is the nearest preceding heading (## Business view -> "Business view").
function precedingHeadingText(el) {
  let n = el.previousElementSibling;
  while (n) {
    if (/^H[1-6]$/.test(n.tagName)) return n.textContent.trim();
    n = n.previousElementSibling;
  }
  return '';
}

// Inline chat SVGs by theme + source. A message re-renders on every streamed chunk, so a
// finished diagram must not go through mermaid again each time.
const svgCache = new Map();
const SVG_CACHE_LIMIT = 100;
const INLINE_MAX_HEIGHT = 800;

function inlineSvg(source) {
  const key = `${isLight() ? 'light' : 'dark'}\n${source}`;
  let svg = svgCache.get(key);
  if (!svg) {
    ensureMermaid();
    svg = mermaid.render(`mmd-${++mermaidSeq}`, source).then((r) => r.svg);
    svgCache.set(key, svg);
    if (svgCache.size > SVG_CACHE_LIMIT) svgCache.delete(svgCache.keys().next().value);
  }
  return svg;
}

// Natural size, shrunk to the chat column, but not below 80% so the labels stay readable
// (a wider diagram scrolls sideways; the modal shows all of it).
const MIN_INLINE_SCALE = 0.8;
function fitInlineSvg(body) {
  const svg = body.querySelector('svg');
  if (!svg) return;
  const vb = svg.viewBox?.baseVal;
  if (vb?.width) {
    svg.setAttribute('width', vb.width);
    svg.style.minWidth = `${Math.round(vb.width * MIN_INLINE_SCALE)}px`;
  }
  svg.removeAttribute('height');
  svg.style.maxWidth = '100%';
  svg.style.height = 'auto';
}

// In-chat card for a ```mermaid block: the diagram itself, drawn in the widget style. A click
// opens the diagram modal (zoom, node notes, apply).
function diagramCard(id, title, source) {
  const card = document.createElement('div');
  card.className = 'chat-diagram';
  card.setAttribute('role', 'button');
  card.tabIndex = 0;
  card.title = 'Open: zoom, notes on nodes, apply';
  const head = document.createElement('div');
  head.className = 'cd-head';
  const name = document.createElement('span');
  name.className = 'cd-title';
  name.textContent = title;
  const open = document.createElement('span');
  open.className = 'cd-open';
  open.textContent = '⤢ Open';
  head.append(name, open);
  const body = document.createElement('div');
  body.className = 'cd-body';
  card.append(head, body);
  const openIt = () => openDiagramById(id);
  card.addEventListener('click', openIt);
  card.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openIt(); }
  });
  inlineSvg(source).then((svg) => {
    body.innerHTML = svg;
    fitInlineSvg(body);
    requestAnimationFrame(() => {
      card.classList.toggle('is-clipped', body.scrollHeight > INLINE_MAX_HEIGHT);
    });
  }, (e) => {
    body.textContent = '';
    const err = document.createElement('pre');
    err.className = 'mermaid-error';
    err.textContent = `Could not draw the diagram: ${String(e?.message || e).split('\n')[0]}\n\n${source}`;
    body.appendChild(err);
  });
  return card;
}

// Walk a rendered message: replace each ```mermaid block (with an optional following
// ```nodemap) with an inline diagram card. Injected into chat render via setMermaidRenderer.
// openFence: the message ends inside an unfinished block, so the last block is still being written.
export function renderMermaidIn(container, { openFence = false } = {}) {
  if (typeof mermaid === 'undefined') return;
  const seq = [...container.querySelectorAll('code.language-mermaid, code.language-nodemap')];
  const lastCode = [...container.querySelectorAll('pre > code')].at(-1);
  let i = 0;
  while (i < seq.length) {
    const code = seq[i];
    if (!code.classList.contains('language-mermaid')) { i++; continue; }
    const src = code.textContent;
    i++;
    let nodemap = {};
    if (i < seq.length && seq[i].classList.contains('language-nodemap')) {
      nodemap = parseNodemap(seq[i].textContent);
      const mp = seq[i].closest('pre');
      if (mp) mp.style.display = 'none';
      i++;
    }
    if (!src.trim()) continue;
    const pre = code.closest('pre') || code;
    if (openFence && code === lastCode) {
      const pending = document.createElement('div');
      pending.className = 'chat-diagram-pending';
      pending.textContent = 'Building diagram…';
      pre.replaceWith(pending);
      continue;
    }
    const id = `dg${++mermaidSeq}`;
    const title = precedingHeadingText(pre) || 'Diagram';
    diagramRegistry.set(id, { source: src, nodemap, comments: [], title });
    pre.replaceWith(diagramCard(id, title, src));
  }
}

function applyDgScale() {
  const c = $('diagram-canvas');
  if (c) c.style.transform = `translate(${dgTx}px, ${dgTy}px) scale(${dgScale})`;
}

// Center the diagram in the stage.
function centerDiagram() {
  const stage = $('diagram-stage');
  const c = $('diagram-canvas');
  if (!stage || !c) return;
  const off = fitOffset(stage.clientWidth, stage.clientHeight, c.offsetWidth, c.offsetHeight);
  dgScale = off.scale; dgTx = off.tx; dgTy = off.ty;
  applyDgScale();
}

export async function openDiagramById(id) {
  const entry = diagramRegistry.get(id);
  if (!entry) return;
  currentDiagramId = id;
  ensureMermaid();
  diagramStore.title = entry.title || 'Diagram';
  diagramStore.open = true;
  syncComments();
  const canvas = $('diagram-canvas');
  canvas.textContent = '';
  const loading = document.createElement('div');
  loading.className = 'dg-loading';
  loading.textContent = 'Rendering…';
  canvas.appendChild(loading);
  dgScale = 1; dgTx = 0; dgTy = 0; applyDgScale();
  try {
    const { svg } = await mermaid.render(`mmd-${++mermaidSeq}`, entry.source);
    canvas.innerHTML = svg;
    normalizeDiagramSvg(canvas);
    wireDiagramNodes(canvas, entry);
    centerDiagram(); // fit + center after render (sizes are known)
  } catch (e) {
    canvas.textContent = '';
    const err = document.createElement('div');
    err.className = 'dg-loading';
    err.textContent = `Failed to render: ${String(e?.message || e)}`;
    canvas.appendChild(err);
  }
}

// Give the SVG an explicit pixel size from its viewBox and drop any max-width cap, so the
// canvas reports the diagram's true size and our fit-to-stage scale controls how big it reads.
function normalizeDiagramSvg(canvas) {
  const svg = canvas.querySelector('svg');
  if (!svg) return;
  svg.style.maxWidth = 'none';
  const vb = svg.viewBox?.baseVal;
  const w = (vb && vb.width) || parseFloat(svg.getAttribute('width')) || svg.getBoundingClientRect().width;
  const h = (vb && vb.height) || parseFloat(svg.getAttribute('height')) || svg.getBoundingClientRect().height;
  if (w && h) {
    svg.setAttribute('width', w);
    svg.setAttribute('height', h);
    svg.style.width = `${w}px`;
    svg.style.height = `${h}px`;
  }
}

// mermaid node id from the SVG element id (flowchart-<nodeId>-<n>).
function nodeIdFromEl(el) {
  const raw = el.id || '';
  const m = raw.match(/^flowchart-(.+?)-\d+$/) || raw.match(/^flowchart-(.+)$/);
  return m ? m[1] : (el.querySelector('.nodeLabel')?.textContent || raw || '').trim();
}

function wireDiagramNodes(canvas, entry) {
  canvas.querySelectorAll('.node, g.node').forEach((n) => {
    n.classList.add('dg-node');
    const nodeId = nodeIdFromEl(n);
    n.dataset.dgNodeId = nodeId;
    n.dataset.dgLabel = (n.querySelector('.nodeLabel')?.textContent || nodeId).trim();
    n.dataset.dgRef = entry.nodemap[nodeId] || '';
    if (entry.comments.some((c) => c.node === nodeId)) n.classList.add('has-note');
  });
}

function openNodeFromEvent(e) {
  const node = e.target?.closest?.('.dg-node');
  if (!node) return false;
  e.preventDefault();
  e.stopPropagation();
  openNodePopover(node.dataset.dgNodeId || '', node.dataset.dgLabel || '', node.dataset.dgRef || '', e.clientX, e.clientY);
  return true;
}

function openNodePopover(nodeId, label, ref, x, y) {
  npTarget = { node: nodeId, label, ref };
  diagramStore.popover = {
    open: true, label, ref,
    x: Math.min(x, window.innerWidth - 330),
    y: Math.min(y, window.innerHeight - 190),
  };
}

export function closeNodePopover() {
  diagramStore.popover = { open: false, label: '', ref: '', x: 0, y: 0 };
  npTarget = null;
}

// Project the active diagram's comments into the store (reassign for reactivity).
function syncComments() {
  const entry = diagramRegistry.get(currentDiagramId);
  diagramStore.comments = entry ? entry.comments.slice() : [];
}

export function saveNote(text) {
  if (!text || !npTarget || !currentDiagramId) { closeNodePopover(); return; }
  const entry = diagramRegistry.get(currentDiagramId);
  const target = npTarget;
  entry.comments.push({ ...target, text });
  closeNodePopover();
  $('diagram-canvas').querySelectorAll('.dg-node').forEach((n) => {
    if (nodeIdFromEl(n) === target.node) n.classList.add('has-note');
  });
  syncComments();
}

export function deleteComment(i) {
  const entry = diagramRegistry.get(currentDiagramId);
  if (!entry) return;
  entry.comments.splice(i, 1);
  syncComments();
  refreshNodeHighlights();
}

function refreshNodeHighlights() {
  const entry = diagramRegistry.get(currentDiagramId);
  if (!entry) return;
  $('diagram-canvas').querySelectorAll('.dg-node').forEach((n) => {
    n.classList.toggle('has-note', entry.comments.some((c) => c.node === nodeIdFromEl(n)));
  });
}

export function closeDiagram() { diagramStore.open = false; closeNodePopover(); }

// Send the notes to the agent — it uses the node->code map to locate code and edit it.
export function applyDiagramViaAgent() {
  const entry = diagramRegistry.get(currentDiagramId);
  if (!entry || !entry.comments.length || !state.activeId) return;
  const notes = entry.comments.map((c) =>
    `- Node "${c.label}"${c.ref ? ` (code: ${c.ref})` : ''}: ${c.text}`).join('\n');
  const msg =
    'I reviewed this flow diagram and want code changes based on my notes on specific nodes.\n\n' +
    'Diagram (mermaid):\n```mermaid\n' + entry.source + '\n```\n\n' +
    (Object.keys(entry.nodemap).length
      ? 'Node → code map:\n```json\n' + JSON.stringify(entry.nodemap, null, 2) + '\n```\n\n'
      : '') +
    'My change notes:\n' + notes + '\n\n' +
    'For each note, locate the corresponding code (use the node→code map and the diagram), make the edits, and briefly explain what changed.';
  closeDiagram();
  send(msg, { label: `✦ Apply diagram notes (${entry.comments.length})` });
}

// Zoom toward a stage point (cx,cy relative to the stage).
function dgZoom(newScale, cx, cy) {
  ({ scale: dgScale, tx: dgTx, ty: dgTy } = zoomAt({ scale: dgScale, tx: dgTx, ty: dgTy }, newScale, cx, cy));
  applyDgScale();
}
function dgZoomCenter(factor) {
  const r = $('diagram-stage').getBoundingClientRect();
  dgZoom(dgScale * factor, r.width / 2, r.height / 2);
}
export function zoomIn() { dgZoomCenter(1.2); }
export function zoomOut() { dgZoomCenter(1 / 1.2); }
export function resetZoom() { centerDiagram(); }

// Wire the stage-level vendor interactions (wheel zoom, drag-to-pan) + Esc-to-close +
// the mermaid re-theme hook. Called once at boot.
export function initDiagram() {
  const stage = $('diagram-stage');
  stage.addEventListener('wheel', (e) => {
    e.preventDefault();
    const r = e.currentTarget.getBoundingClientRect();
    dgZoom(dgScale * (e.deltaY < 0 ? 1.1 : 0.9), e.clientX - r.left, e.clientY - r.top);
  }, { passive: false });
  stage.addEventListener('click', openNodeFromEvent);
  stage.addEventListener('contextmenu', openNodeFromEvent);

  let dgPan = null;
  stage.addEventListener('mousedown', (e) => {
    if (e.button !== 0 || e.target.closest('.dg-node')) return; // node clicks don't pan
    dgPan = { x: e.clientX, y: e.clientY, tx: dgTx, ty: dgTy };
    stage.classList.add('panning');
  });
  window.addEventListener('mousemove', (e) => {
    if (!dgPan) return;
    dgTx = dgPan.tx + (e.clientX - dgPan.x);
    dgTy = dgPan.ty + (e.clientY - dgPan.y);
    applyDgScale();
  });
  window.addEventListener('mouseup', () => {
    if (dgPan) { dgPan = null; stage.classList.remove('panning'); }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && diagramStore.open) closeDiagram();
  });

  // mermaid doesn't read CSS vars — re-init so the next render picks up the new theme.
  registerWidgetThemer(() => {
    if (typeof mermaid !== 'undefined' && mermaidReady) { mermaidReady = false; ensureMermaid(); }
  });
}
