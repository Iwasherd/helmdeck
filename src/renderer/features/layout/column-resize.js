// Column resize: Svelte owns the splitter events; this adapter owns only the active
// pointer gesture and persisted width. That also supports the lazily-mounted browser.
import { registerUiActions } from '../shell/ui-actions.js';

export function restoreColumnWidth(node, targetId) {
  const saved = Number(localStorage.getItem(`deck.w.${targetId}`));
  if (Number.isFinite(saved) && saved >= 160) node.style.width = `${saved}px`;
}

export function startColumnResize(e, targetId, fromRight = false) {
  const splitter = e?.currentTarget;
  const target = document.getElementById(targetId);
  if (!splitter || !target) return;

  e.preventDefault();
  splitter.classList.add('dragging');
  document.body.classList.add('resizing'); // keep webviews from consuming mousemove
  const startX = e.clientX;
  const startWidth = target.getBoundingClientRect().width;
  let lastW = startWidth;
  const onMove = (ev) => {
    const delta = ev.clientX - startX;
    lastW = Math.max(160, Math.min(window.innerWidth * 0.7, fromRight ? startWidth - delta : startWidth + delta));
    target.style.width = `${lastW}px`;
  };
  const onUp = () => {
    splitter.classList.remove('dragging');
    document.body.classList.remove('resizing');
    localStorage.setItem(`deck.w.${targetId}`, Math.round(lastW));
    document.removeEventListener('mousemove', onMove);
    document.removeEventListener('mouseup', onUp);
  };
  document.addEventListener('mousemove', onMove);
  document.addEventListener('mouseup', onUp);
}

export function resizeColumnByKey(e, targetId, fromRight = false) {
  if (e?.key !== 'ArrowLeft' && e?.key !== 'ArrowRight') return;
  const target = document.getElementById(targetId);
  if (!target) return;
  e.preventDefault();
  const direction = e.key === 'ArrowRight' ? 1 : -1;
  const delta = direction * (e.shiftKey ? 40 : 16) * (fromRight ? -1 : 1);
  const width = Math.max(160, Math.min(window.innerWidth * 0.7, target.getBoundingClientRect().width + delta));
  target.style.width = `${width}px`;
  localStorage.setItem(`deck.w.${targetId}`, Math.round(width));
}

let initialized = false;

export function initColumnResize() {
  if (initialized) return;
  initialized = true;
  registerUiActions({
    'layout:resize': startColumnResize,
    'layout:resize-key': resizeColumnByKey,
  });
}
