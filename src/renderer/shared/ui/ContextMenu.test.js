import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/svelte';
import ContextMenu from './ContextMenu.svelte';
import { ctxMenuStore } from './context-menu.svelte.js';

beforeEach(() => Object.assign(ctxMenuStore, { open: true, x: 5, y: 5, items: [] }));
afterEach(() => cleanup());

describe('ContextMenu', () => {
  it('renders items and runs the action on click', async () => {
    const action = vi.fn();
    ctxMenuStore.items = [{ label: 'Rename', icon: 'i-lucide-pencil', meta: 'project', action }, { sep: true }, { label: 'Delete', danger: true, action() {} }];
    const { container, getByText } = render(ContextMenu);
    expect(container.querySelector('.i-lucide-pencil')).toBeTruthy();
    expect(getByText('project')).toBeTruthy();
    await fireEvent.click(getByText('Rename'));
    expect(action).toHaveBeenCalled();
    expect(ctxMenuStore.open).toBe(false);
  });

  it('renders nothing when closed', () => {
    ctxMenuStore.open = false;
    const { queryByText } = render(ContextMenu);
    ctxMenuStore.items = [{ label: 'X', action() {} }];
    expect(queryByText('X')).toBeNull();
  });
});
