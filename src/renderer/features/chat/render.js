// Chat render bridge: markdown -> DOM (+ code blocks + model badge), tool-card previews.
// These are passed to ChatLog as props. The mermaid renderer is injected via
// setMermaidRenderer (the diagram widget lives in app.js/features/diagram) to avoid a
// hard dependency from chat onto the diagram feature.
import { mount } from 'svelte';
import DOMPurify from 'dompurify';
import { shortModelName } from '../../lib/model-name.js';
import CodeBlock from './CodeBlock.svelte';
import { isLocalImageSrc } from './local-images.js';
import { renderTaskCardsIn } from './task-cards.js';
import { endsInsideFence, liveWidgets, moveNode, renderWidgetsIn } from './widgets.js';

if (typeof marked !== 'undefined') marked.setOptions({ gfm: true, breaks: true });

// Agent output is untrusted: strip scripts, event handlers and javascript: URLs before it
// reaches the DOM. Local paths (file://, C:\\) stay allowed for links and images.
const SAFE_URI = /^(?:(?:https?|mailto|tel|file):|[a-z]:[\\/]|[^a-z]|[a-z+.-]+(?:[^a-z+.:-]|$))/i;
export function sanitizeMarkdownHtml(html) {
  return DOMPurify.sanitize(html, { ALLOWED_URI_REGEXP: SAFE_URI, FORBID_TAGS: ['style', 'form'] });
}

let mermaidRenderer = () => {};
export function setMermaidRenderer(fn) { mermaidRenderer = typeof fn === 'function' ? fn : () => {}; }
let linkHandler = null;
export function setMarkdownLinkHandler(fn) { linkHandler = typeof fn === 'function' ? fn : null; }
let imageLoader = null;
export function setMarkdownImageLoader(fn) { imageLoader = typeof fn === 'function' ? fn : null; }
let imageOpener = null;
export function setMarkdownImageOpener(fn) { imageOpener = typeof fn === 'function' ? fn : null; }

// Local image paths cannot load from the app:// page. Parse into an inert template first
// (no request for the raw src), then let the app loader supply a data: URL.
function loadLocalImages(root) {
  if (!imageLoader) return;
  root.querySelectorAll('img[src]').forEach((img) => {
    const src = img.getAttribute('src') || '';
    if (!isLocalImageSrc(src)) return;
    img.removeAttribute('src');
    img.dataset.localSrc = src;
    Promise.resolve(imageLoader(src))
      .then((url) => { if (url && img.dataset.localSrc === src) img.src = url; })
      .catch(() => { /* keep the alt text */ });
  });
}

// Swap in freshly parsed content and turn ```widget blocks into live widgets (before code
// blocks get their headers). A message re-renders on every streamed chunk; a finished widget
// is moved into the new content while still attached, so it keeps running instead of reloading.
function replaceKeepingWidgets(el, fragment, openFence) {
  const reuse = liveWidgets(el);
  if (!reuse.size) {
    el.replaceChildren(fragment);
    renderWidgetsIn(el, { openFence });
    return;
  }
  const staging = document.createElement('div');
  staging.appendChild(fragment);
  el.appendChild(staging);
  renderWidgetsIn(staging, { openFence, reuse });
  [...el.childNodes].forEach((node) => { if (node !== staging) node.remove(); });
  while (staging.firstChild) moveNode(el, staging.firstChild, staging);
  staging.remove();
}

// Render markdown into an assistant element (headings, lists, tables, code, mermaid).
export function renderMarkdown(el, text) {
  if (typeof marked === 'undefined') { el.textContent = text; return; }
  const openFence = endsInsideFence(text);
  try {
    const tpl = document.createElement('template');
    tpl.innerHTML = sanitizeMarkdownHtml(marked.parse(text || ''));
    loadLocalImages(tpl.content);
    renderTaskCardsIn(tpl.content, { openFence });
    replaceKeepingWidgets(el, tpl.content, openFence);
  } catch {
    el.textContent = text;
    return;
  }
  // highlight code blocks (except mermaid — drawn as a diagram)
  if (typeof hljs !== 'undefined') {
    el.querySelectorAll('pre code').forEach((block) => {
      if (block.matches('.language-mermaid, .language-message')) return;
      try { hljs.highlightElement(block); } catch { /* unknown language */ }
    });
  }
  // Code-block header (lang + Copy) — a Svelte component per <pre> (mermaid skipped).
  el.querySelectorAll('pre').forEach((pre) => {
    const code = pre.querySelector('code');
    if (!code || code.classList.contains('language-mermaid')) return;
    const langClass = [...code.classList].find((c) => c.startsWith('language-'));
    const lang = langClass ? langClass.slice(9) : '';
    const holder = document.createElement('div');
    pre.replaceWith(holder);
    mount(CodeBlock, { target: holder, props: { lang, html: code.innerHTML, text: code.textContent || '' } });
  });
  // Let the app decide between the embedded browser, system browser, or file manager.
  el.querySelectorAll('a[href]').forEach((a) => {
    const href = a.getAttribute('href') || '';
    a.rel = 'noreferrer';
    a.addEventListener('click', (e) => {
      if (!linkHandler) return;
      e.preventDefault();
      linkHandler(href, e, a);
    });
    a.addEventListener('contextmenu', (e) => {
      if (!linkHandler) return;
      e.preventDefault();
      linkHandler(href, e, a, { menu: true });
    });
  });
  // Inline images show as thumbnails; a click opens the full-size image (linked images keep the link).
  el.querySelectorAll('img').forEach((img) => {
    if (img.closest('a')) return;
    img.classList.add('chat-img');
    img.addEventListener('click', (e) => {
      const src = img.dataset.localSrc || img.getAttribute('src') || '';
      if (!imageOpener || !src) return;
      e.preventDefault();
      imageOpener(src, e, img);
    });
  });
  // mermaid blocks -> diagrams (async, injected)
  mermaidRenderer(el, { openFence });
}

// Render an assistant body into a DOM node: markdown + model badge.
export function renderAssistant(node, text, model) {
  renderMarkdown(node, text);
  attachModelBadge(node, model);
}

// "Which model answered" badge under an assistant message. Added AFTER renderMarkdown
// (which overwrites innerHTML), so it lives as an extra child node.
function attachModelBadge(el, model) {
  if (!el || !model) return el;
  const name = shortModelName(model);
  if (!name) return el;
  let badge = el.querySelector(':scope > .msg-model');
  if (!badge) { badge = document.createElement('div'); badge.className = 'msg-model'; el.appendChild(badge); }
  badge.textContent = name;
  badge.title = model;
  return el;
}

// DOM block previewing the diff of an upcoming edit (or null).
export function buildEditPreview(name, input) {
  if (!input) return null;
  const filePath = input.file_path || input.path || '';
  let rows = []; // [{ t:'del'|'add'|'ctx'|'meta', text }]
  let pairs = []; // [{ del:[lines], add:[lines] }]
  if (name === 'Edit' && input.old_string != null && input.new_string != null) {
    pairs.push({ del: String(input.old_string).split('\n'), add: String(input.new_string).split('\n') });
  } else if (name === 'MultiEdit' && Array.isArray(input.edits)) {
    pairs = input.edits.map((e) => ({
      del: String(e.old_string ?? '').split('\n'),
      add: String(e.new_string ?? '').split('\n'),
    }));
  } else if (name === 'Write' && input.content != null) {
    pairs.push({ del: [], add: String(input.content).split('\n') });
  } else if (input.diff != null) {
    rows = unifiedDiffRows(String(input.diff));
  } else if (/apply[_-]?patch/i.test(name) && (input.input != null || input.patch != null)) {
    rows = patchRows(String(input.input ?? input.patch ?? ''));
  } else {
    return null;
  }

  if (!rows.length) {
    for (const p of pairs) {
      rows.push(...p.del.map((text) => ({ t: 'del', text })));
      rows.push(...p.add.map((text) => ({ t: 'add', text })));
    }
  }

  const wrap = document.createElement('div');
  wrap.className = 'tool-diff';
  const lang = languageForPath(filePath);
  let shown = 0;
  const MAX = 60; // keep the card compact
  for (const row of rows) {
    if (shown++ >= MAX) break;
    wrap.appendChild(diffLine(row, lang));
  }
  const total = rows.length;
  if (total > MAX) {
    const more = document.createElement('div');
    more.className = 'tdl meta';
    more.textContent = `… +${total - MAX} more lines`;
    wrap.appendChild(more);
  }
  return wrap;
}

function unifiedDiffRows(diff) {
  const rows = [];
  for (const line of String(diff || '').split('\n')) {
    if (!line) { rows.push({ t: 'ctx', text: '' }); continue; }
    if (line.startsWith('@@')) rows.push({ t: 'meta', text: line });
    else if (line.startsWith('+') && !line.startsWith('+++')) rows.push({ t: 'add', text: line.slice(1) });
    else if (line.startsWith('-') && !line.startsWith('---')) rows.push({ t: 'del', text: line.slice(1) });
    else if (/^(diff --git|index |--- |\+\+\+ )/.test(line)) rows.push({ t: 'meta', text: line });
    else rows.push({ t: 'ctx', text: line.startsWith(' ') ? line.slice(1) : line });
  }
  return rows.filter((r) => r.t !== 'meta' || r.text.trim());
}

function patchRows(patch) {
  return String(patch || '')
    .split('\n')
    .filter((line) => !/^\*\*\* (Begin|End) Patch/.test(line))
    .flatMap((line) => {
      if (/^\*\*\* (Update|Add|Delete|Move to) File:/.test(line)) return [{ t: 'meta', text: line.replace(/^\*\*\* /, '') }];
      if (/^@@/.test(line)) return [{ t: 'meta', text: line }];
      if (line.startsWith('+')) return [{ t: 'add', text: line.slice(1) }];
      if (line.startsWith('-')) return [{ t: 'del', text: line.slice(1) }];
      return line ? [{ t: 'ctx', text: line.startsWith(' ') ? line.slice(1) : line }] : [];
    });
}

function diffLine(row, lang) {
  const line = document.createElement('div');
  line.className = `tdl ${row.t}`;
  if (row.t === 'meta') {
    line.textContent = row.text;
    return line;
  }
  const sign = document.createElement('span');
  sign.className = 'diff-sign';
  sign.textContent = row.t === 'add' ? '+' : row.t === 'del' ? '-' : ' ';
  const code = document.createElement('code');
  code.className = 'diff-code hljs';
  code.innerHTML = highlightCode(row.text, lang);
  line.append(sign, code);
  return line;
}

function highlightCode(text, lang) {
  if (lang && typeof hljs !== 'undefined' && hljs.getLanguage(lang)) {
    try { return hljs.highlight(text, { language: lang }).value; } catch { /* fallthrough */ }
  }
  const span = document.createElement('span');
  span.textContent = text;
  return span.innerHTML;
}

function languageForPath(path = '') {
  const ext = String(path).split('.').pop()?.toLowerCase();
  return ({
    js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript',
    ts: 'typescript', tsx: 'typescript',
    svelte: 'svelte', json: 'json', css: 'css', scss: 'scss', html: 'html',
    py: 'python', rb: 'ruby', go: 'go', rs: 'rust', java: 'java',
    kt: 'kotlin', swift: 'swift', php: 'php', sql: 'sql', sh: 'bash',
    yml: 'yaml', yaml: 'yaml',
  })[ext] || '';
}

export function summarizeToolInput(name, input) {
  if (!input) return '';
  if (name === 'MCP confirmation') return [input.serverName, input.message, input.url].filter(Boolean).join('\n');
  if (input.command) return input.command;
  if (input.file_path) return input.file_path;
  if (input.pattern) return input.pattern;
  if (input.prompt) return String(input.prompt).slice(0, 200);
  const json = JSON.stringify(input);
  return json.length > 2 ? json.slice(0, 300) : '';
}
