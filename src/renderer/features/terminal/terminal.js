// Per-project terminal (persistent via tmux in main). Thin imperative adapter over xterm
// (vendor globals Terminal/FitAddon) — legitimately touches the DOM. initTerminal() wires
// the chrome, the term data/exit channels, the toggle keybind, and the theme re-skinner.
import deck from '../../shared/ipc/deck.js';
import { state } from '../../entities/session/session.js';
import { registerWidgetThemer } from '../../shared/theme/index.js';
import { layout } from '../layout/model.svelte.js';
import { registerUiActions } from '../shell/ui-actions.js';

let termPanel, termSplit;
const terms = new Map(); // projectId -> { term, fit, el, opened }

function termTheme(resolved = document.documentElement.dataset.theme || 'dark') {
  if (resolved === 'light') {
    return { background: '#ffffff', foreground: '#2a2620', cursor: '#2f7351', selectionBackground: '#cfe3da' };
  }
  return { background: '#141311', foreground: '#e8e6dd', cursor: '#4c9d74', selectionBackground: '#3a382f' };
}

function getTermState(projectId) {
  if (!terms.has(projectId)) {
    const el = document.createElement('div');
    el.className = 'term-instance';
    document.getElementById('term-container').appendChild(el);
    const term = new Terminal({
      fontSize: 13,
      fontFamily: "'JetBrains Mono', 'Fira Code', monospace",
      theme: termTheme(),
      cursorBlink: true,
      scrollback: 5000,
    });
    const fit = new FitAddon.FitAddon();
    term.loadAddon(fit);
    term.open(el);
    term.onData((data) => deck.termInput(projectId, data));
    term.onResize(({ cols, rows }) => deck.termResize(projectId, cols, rows));
    terms.set(projectId, { term, fit, el, opened: false });
  }
  return terms.get(projectId);
}

export async function toggleTerminal(force) {
  if (!state.activeId) return;
  const show = force ?? !layout.terminal;
  layout.terminal = show;
  if (!show) return;
  showProjectTerminal(state.activeId);
}

export async function showProjectTerminal(projectId) {
  // show the active project's terminal, hide the rest
  for (const [id, t] of terms) t.el.hidden = id !== projectId;
  const t = getTermState(projectId);
  t.el.hidden = false;
  requestAnimationFrame(async () => {
    t.fit.fit();
    if (!t.opened) {
      t.opened = true;
      const { tmux } = await deck.termOpen(projectId, { cols: t.term.cols, rows: t.term.rows });
      const badge = document.getElementById('term-badge');
      if (tmux) {
        badge.textContent = '● tmux — survives app restarts';
        badge.className = '';
      } else if (tmux === false) {
        badge.textContent = 'plain shell — install tmux for persistence';
        badge.className = 'plain';
      }
    }
    t.term.focus();
  });
}

// Re-show the active project's terminal only if the panel is currently open (used on project switch).
export function showProjectTerminalIfOpen(projectId) {
  if (layout.terminal) showProjectTerminal(projectId);
}

// Wire the terminal once at boot: chrome, data/exit channels, toggle keybind, theme re-skin.
export function initTerminal() {
  termPanel = document.getElementById('term-panel');
  termSplit = document.getElementById('split-term');

  deck.onTermData((projectId, data) => { terms.get(projectId)?.term.write(data); });
  deck.onTermExit((projectId, code) => {
    const t = terms.get(projectId);
    if (t) {
      t.opened = false;
      t.term.writeln(`\r\n\x1b[90m[session ended, code ${code}]\x1b[0m`);
    }
  });

  registerUiActions({
    'terminal:hide': () => toggleTerminal(false),
    'global:keydown': (e) => {
      if (e.ctrlKey && e.code === 'Backquote') { e.preventDefault(); toggleTerminal(); }
    },
  });

  // Vertical resize of the terminal panel.
  termSplit.addEventListener('mousedown', (e) => {
    e.preventDefault();
    termSplit.classList.add('dragging');
    document.body.classList.add('resizing');
    const startY = e.clientY;
    const startH = termPanel.getBoundingClientRect().height;
    const t = state.activeId ? terms.get(state.activeId) : null;
    const onMove = (ev) => {
      const h = startH - (ev.clientY - startY);
      termPanel.style.height = Math.max(100, Math.min(window.innerHeight * 0.7, h)) + 'px';
      t?.fit.fit();
    };
    const onUp = () => {
      termSplit.classList.remove('dragging');
      document.body.classList.remove('resizing');
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  });

  window.addEventListener('resize', () => {
    if (layout.terminal && state.activeId) terms.get(state.activeId)?.fit.fit();
  });

  // xterm can't read CSS vars — recolor live terminals on theme change.
  registerWidgetThemer((resolved) => {
    for (const t of terms.values()) t.term.options.theme = termTheme(resolved);
  });
}
