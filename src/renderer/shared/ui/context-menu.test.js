import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ctxMenuStore, showContextMenu, hideContextMenu, promptMenu, pickItem } from './context-menu.svelte.js';

beforeEach(() => Object.assign(ctxMenuStore, { open: false, x: 0, y: 0, items: [] }));

describe('context-menu', () => {
  it('showContextMenu opens at coords with the given items', () => {
    const items = [{ label: 'A', action() {} }];
    showContextMenu(10, 20, items);
    expect(ctxMenuStore).toMatchObject({ open: true, x: 10, y: 20 });
    expect(ctxMenuStore.items.length).toBe(1);
    expect(ctxMenuStore.items[0].label).toBe('A');
  });

  it('pickItem in menu mode runs the action and closes', () => {
    const action = vi.fn();
    showContextMenu(0, 0, [{ label: 'A', action }]);
    pickItem({ label: 'A', action });
    expect(action).toHaveBeenCalled();
    expect(ctxMenuStore.open).toBe(false);
  });

  it('promptMenu resolves the selected value via pickItem', async () => {
    const p = promptMenu(null, [{ label: 'X', value: 'x' }]);
    expect(ctxMenuStore.open).toBe(true);
    pickItem({ label: 'X', value: 'x' });
    await expect(p).resolves.toBe('x');
  });

  it('promptMenu resolves null when dismissed', async () => {
    const p = promptMenu(null, [{ label: 'X', value: 'x' }]);
    hideContextMenu();
    await expect(p).resolves.toBeNull();
  });
});
