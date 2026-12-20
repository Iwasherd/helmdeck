import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resizeColumnByKey, restoreColumnWidth, startColumnResize } from './column-resize.js';

describe('column resize', () => {
  beforeEach(() => {
    document.body.innerHTML = '<div id="split"></div><aside id="column"></aside>';
    localStorage.clear();
  });

  it('starts from a Svelte-owned splitter and persists the resulting width', () => {
    const splitter = document.getElementById('split');
    const column = document.getElementById('column');
    vi.spyOn(column, 'getBoundingClientRect').mockReturnValue({ width: 300 });
    startColumnResize({ currentTarget: splitter, clientX: 100, preventDefault: vi.fn() }, 'column');
    document.dispatchEvent(new MouseEvent('mousemove', { clientX: 180 }));
    document.dispatchEvent(new MouseEvent('mouseup'));
    expect(column.style.width).toBe('380px');
    expect(localStorage.getItem('deck.w.column')).toBe('380');
  });

  it('does nothing when a lazy column is not mounted', () => {
    expect(() => startColumnResize({ currentTarget: document.getElementById('split') }, 'missing')).not.toThrow();
  });

  it('restores width when a lazy column mounts', () => {
    localStorage.setItem('deck.w.column', '420');
    const column = document.getElementById('column');
    restoreColumnWidth(column, 'column');
    expect(column.style.width).toBe('420px');
  });

  it('supports keyboard resizing', () => {
    const column = document.getElementById('column');
    vi.spyOn(column, 'getBoundingClientRect').mockReturnValue({ width: 300 });
    resizeColumnByKey({ key: 'ArrowRight', preventDefault: vi.fn(), shiftKey: false }, 'column');
    expect(column.style.width).toBe('316px');
  });
});
