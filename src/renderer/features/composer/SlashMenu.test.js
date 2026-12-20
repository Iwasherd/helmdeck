import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushSync } from 'svelte';
import { render, fireEvent, cleanup } from '@testing-library/svelte';
import SlashMenu from './SlashMenu.svelte';
import { slashMenuStore } from './model.svelte.js';

const reset = () => Object.assign(slashMenuStore, { open: false, items: [], sel: 0, pos: { left: 0, width: 0, bottom: 0 } });
beforeEach(reset);
afterEach(() => cleanup());

describe('SlashMenu', () => {
  it('hidden when closed', () => {
    const { container } = render(SlashMenu);
    expect(container.querySelector('#slash-menu')).toBeFalsy();
  });

  it('renders items with name/desc/tag and marks selection', () => {
    slashMenuStore.items = [
      { name: '/map', desc: 'treemap', tag: 'Helmdeck' },
      { name: '/compact', desc: 'compact ctx', tag: 'Agent' },
    ];
    slashMenuStore.sel = 1;
    slashMenuStore.open = true;
    const { container } = render(SlashMenu);
    flushSync();
    const items = [...container.querySelectorAll('.slash-item')];
    expect(items.length).toBe(2);
    expect(items[0].querySelector('.slash-name').textContent).toBe('/map');
    expect(items[0].querySelector('.slash-tag').textContent).toBe('Helmdeck');
    expect(items[1].className).toContain('sel');
  });

  it('mousedown fires onChoose with index', async () => {
    slashMenuStore.items = [{ name: '/a', desc: '', tag: 'Helmdeck' }, { name: '/b', desc: '', tag: 'Helmdeck' }];
    slashMenuStore.open = true;
    const onChoose = vi.fn();
    const { container } = render(SlashMenu, { props: { onChoose } });
    flushSync();
    await fireEvent.mouseDown(container.querySelectorAll('.slash-item')[1]);
    expect(onChoose).toHaveBeenCalledWith(1);
  });

  it('applies fixed position from store', () => {
    slashMenuStore.items = [{ name: '/a', desc: '', tag: 'Helmdeck' }];
    slashMenuStore.pos = { left: 12, width: 300, bottom: 80 };
    slashMenuStore.open = true;
    const { container } = render(SlashMenu);
    flushSync();
    const menu = container.querySelector('#slash-menu');
    expect(menu.style.left).toBe('12px');
    expect(menu.style.width).toBe('300px');
    expect(menu.style.bottom).toBe('80px');
  });
});
