// Interactive ```widget blocks: the agent writes an HTML fragment (with optional <style> and
// <script>), and the chat shows it inside a sandboxed iframe. The sandbox has no same-origin
// access and the CSP blocks every network request, so a widget cannot reach Helmdeck or the web.

// Taller widgets are cut to this height and get a full-screen button.
const MAX_HEIGHT = 800;
const FRAME_PAGE = 'widget-frame.html';
const DEFAULT_HEIGHT = 160;
// Keep the last known height per widget so a re-render during streaming does not jump.
const knownHeights = new Map();

const CSP = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:";

// Shared look: the same tokens and classes exist in Helmdeck Mobile (lib/src/widget_document.dart).
export const WIDGET_BASE_CSS = `
:root{--bg:#0b0d10;--card:#111418;--card-2:#1a1e24;--border:#2a2f37;--text:#f2f4f7;--muted:#9aa3ae;
--accent:#3b6cf0;--accent-soft:#16244a;--ok:#36a46b;--ok-soft:#0e2418;--warn:#d4822a;--bad:#e0524f;--radius:16px;color-scheme:dark}
:root.light{--bg:#ffffff;--card:#f6f7f9;--card-2:#eceff3;--border:#d9dee5;--text:#14171c;--muted:#5d6672;
--accent:#2f5fe0;--accent-soft:#e3ebff;--ok:#1f8a52;--ok-soft:#e1f4e9;--warn:#c06d14;--bad:#c93b38;color-scheme:light}
*{box-sizing:border-box}
html,body{margin:0;background:transparent;color:var(--text);font:15px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",Inter,Roboto,sans-serif}
body{padding:2px}
h1,h2,h3{margin:0 0 .5em;line-height:1.2}h1{font-size:22px}h2{font-size:18px}h3{font-size:16px}
p{margin:.4em 0}
.card{background:var(--card);border:1px solid var(--border);border-radius:var(--radius);padding:16px}
.box{border:1px solid var(--border);border-radius:12px;padding:10px 14px;background:var(--bg)}
.box.accent{border-color:var(--accent);background:var(--accent-soft)}
.box.ok{border-color:var(--ok);background:var(--ok-soft)}
.box.dashed{border-style:dashed}
.muted{color:var(--muted)}.small{font-size:13px}.center{text-align:center}.mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
.row{display:flex;align-items:center;justify-content:space-between;gap:12px}
.stack{display:flex;flex-direction:column;gap:10px}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px}
.grid-2{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.arrow{text-align:center;color:var(--muted);line-height:1;margin:6px 0}
.metric{font-size:32px;font-weight:700;letter-spacing:-.5px}
.pill{display:inline-block;padding:3px 10px;border-radius:999px;background:var(--card-2);color:var(--muted);font-size:13px}
.btn{display:block;width:100%;border:0;border-radius:12px;padding:12px 16px;font:600 16px/1.2 inherit;cursor:pointer;background:var(--accent);color:#fff}
.btn.secondary{background:var(--text);color:var(--bg)}
.btn:active{transform:scale(.99)}
.bar{height:22px;border-radius:8px;background:var(--card-2);overflow:hidden}
.bar>span{display:block;height:100%;border-radius:8px;background:var(--accent)}
.bar>span.ok{background:var(--ok)}.bar>span.warn{background:var(--warn)}.bar>span.bad{background:var(--bad)}.bar>span.neutral{background:#64748b}
input[type=range]{width:100%;accent-color:var(--accent)}
input,select{font:inherit;color:var(--text);background:var(--bg);border:1px solid var(--border);border-radius:10px;padding:8px 10px}
table{width:100%;border-collapse:collapse}td,th{padding:8px 4px;border-bottom:1px solid var(--border);text-align:left}
hr{border:0;border-top:1px solid var(--border);margin:12px 0}
`;

const RESIZE_SCRIPT = `
(function(){function send(){var h=Math.ceil(document.documentElement.getBoundingClientRect().height);
parent.postMessage({deckWidgetHeight:h},'*');}
addEventListener('load',send);if(window.ResizeObserver)new ResizeObserver(send).observe(document.documentElement);send();})();
`;

// A complete, self-contained page for one widget.
export function buildWidgetDocument(source, { dark = true, autoHeight = true } = {}) {
  return `<!doctype html><html class="${dark ? 'dark' : 'light'}"><head><meta charset="utf-8">`
    + `<meta http-equiv="Content-Security-Policy" content="${CSP}">`
    + '<meta name="viewport" content="width=device-width,initial-scale=1">'
    + `<style>${WIDGET_BASE_CSS}</style></head><body>${source}`
    + (autoHeight ? `<script>${RESIZE_SCRIPT}</script>` : '')
    + '</body></html>';
}

// True when the text ends inside an unfinished fenced block (the agent is still writing it).
export function endsInsideFence(text) {
  const fences = String(text || '').match(/^ {0,3}(```|~~~)/gm);
  return !!fences && fences.length % 2 === 1;
}

// The Helmdeck page CSP blocks inline scripts and a srcdoc iframe inherits it, so the widget loads
// through a host page with its own CSP (public/widget-frame.html).
export function widgetFrameUrl(source, { dark = true, autoHeight = true } = {}) {
  return `${FRAME_PAGE}#${encodeURIComponent(buildWidgetDocument(source, { dark, autoHeight }))}`;
}

function createFrame(source, className) {
  const frame = document.createElement('iframe');
  frame.className = className;
  frame.setAttribute('sandbox', 'allow-scripts');
  frame.setAttribute('title', 'Interactive widget');
  frame.src = widgetFrameUrl(source, { dark: document.documentElement.dataset.theme !== 'light' });
  return frame;
}

function applyHeight(frame, height) {
  const clamped = Math.min(MAX_HEIGHT, Math.max(40, height));
  frame.style.height = `${clamped}px`;
  frame.parentElement?.classList.toggle('is-clipped', height > MAX_HEIGHT);
  knownHeights.set(frame.dataset.widgetKey, height);
}

let listening = false;
function listenForHeights() {
  if (listening) return;
  listening = true;
  window.addEventListener('message', (event) => {
    const height = Number(event.data?.deckWidgetHeight);
    if (!Number.isFinite(height) || height <= 0) return;
    for (const frame of document.querySelectorAll('iframe.chat-widget-frame')) {
      if (frame.contentWindow === event.source) applyHeight(frame, height);
    }
  });
}

// A widget taller than MAX_HEIGHT opens over the whole window.
function openFullScreen(source) {
  const overlay = document.createElement('div');
  overlay.className = 'chat-widget-overlay';
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'chat-widget-close';
  close.textContent = '✕';
  close.title = 'Close (Esc)';
  const frame = createFrame(source, 'chat-widget-full');
  overlay.append(close, frame);
  const onKey = (event) => { if (event.key === 'Escape') done(); };
  function done() {
    overlay.remove();
    document.removeEventListener('keydown', onKey, true);
  }
  close.addEventListener('click', done);
  overlay.addEventListener('click', (event) => { if (event.target === overlay) done(); });
  document.addEventListener('keydown', onKey, true);
  document.body.appendChild(overlay);
}

// Live widgets in the element, by key, so a re-render during streaming can keep them.
export function liveWidgets(el) {
  const map = new Map();
  el.querySelectorAll('.chat-widget[data-widget-key]').forEach((holder) => {
    if (!map.has(holder.dataset.widgetKey)) map.set(holder.dataset.widgetKey, holder);
  });
  return map;
}

// moveBefore keeps an iframe running while it moves (Chromium 133+). insertBefore reloads it.
export function moveNode(parent, node, before) {
  if (typeof parent.moveBefore === 'function') {
    try { parent.moveBefore(node, before); return; } catch { /* fall back below */ }
  }
  parent.insertBefore(node, before);
}

function widgetKey(source) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < source.length; i += 1) {
    hash ^= source.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

// Replace each finished ```widget block in a rendered message with a live widget.
// openFence: the message text ends inside an unfinished fenced block.
// reuse: live widgets from the previous render (see liveWidgets); a match is moved, not reloaded.
export function renderWidgetsIn(container, { openFence = false, reuse = null } = {}) {
  const blocks = [...container.querySelectorAll('pre > code.language-widget')];
  if (!blocks.length) return;
  const lastCode = [...container.querySelectorAll('pre > code')].at(-1);
  listenForHeights();
  blocks.forEach((code, index) => {
    const pre = code.parentElement;
    // The agent is still writing this block: show a placeholder instead of half a widget.
    if (openFence && index === blocks.length - 1 && code === lastCode) {
      const pending = document.createElement('div');
      pending.className = 'chat-widget chat-widget-pending';
      pending.textContent = 'Building widget…';
      pre.replaceWith(pending);
      return;
    }
    const source = code.textContent || '';
    const key = widgetKey(source);
    const kept = reuse?.get(key);
    if (kept) {
      reuse.delete(key);
      moveNode(pre.parentNode, kept, pre);
      pre.remove();
      return;
    }
    const frame = createFrame(source, 'chat-widget-frame');
    frame.dataset.widgetKey = key;
    const holder = document.createElement('div');
    holder.className = 'chat-widget';
    holder.dataset.widgetKey = key;
    const expand = document.createElement('button');
    expand.type = 'button';
    expand.className = 'chat-widget-expand';
    expand.textContent = '⤢ Full screen';
    expand.addEventListener('click', () => openFullScreen(source));
    holder.append(frame, expand);
    applyHeight(frame, knownHeights.get(key) || DEFAULT_HEIGHT);
    pre.replaceWith(holder);
  });
}
