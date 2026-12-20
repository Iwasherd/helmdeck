import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { flushSync } from 'svelte';
import { render, fireEvent, cleanup } from '@testing-library/svelte';
import MentionMenu from './MentionMenu.svelte';
import { mentionMenuStore } from './model.svelte.js';

const reset = () => Object.assign(mentionMenuStore, { open: false, items: [], sel: 0, at: -1, pos: { left: 0, width: 0, bottom: 0 } });
beforeEach(reset);
afterEach(() => cleanup());

describe('MentionMenu', () => {
  it('hidden when closed', () => {
    const { container } = render(MentionMenu);
    expect(container.querySelector('#mention-menu')).toBeFalsy();
  });

  it('renders name + dir and marks selection', () => {
    mentionMenuStore.items = [
      { name: 'app.js', dir: 'src/', insert: 'src/app.js' },
      { name: 'README.md', dir: '', insert: 'README.md' },
    ];
    mentionMenuStore.sel = 0;
    mentionMenuStore.open = true;
    const { container } = render(MentionMenu);
    flushSync();
    const items = [...container.querySelectorAll('.mention-item')];
    expect(items.length).toBe(2);
    expect(items[0].querySelector('.mention-name').textContent).toBe('app.js');
    expect(items[0].querySelector('.mention-dir').textContent).toBe('src/');
    expect(items[0].className).toContain('sel');
  });

  it('mousedown fires onChoose with index', async () => {
    mentionMenuStore.items = [{ name: 'a', dir: '', insert: 'a' }, { name: 'b', dir: '', insert: 'b' }];
    mentionMenuStore.open = true;
    const onChoose = vi.fn();
    const { container } = render(MentionMenu, { props: { onChoose } });
    flushSync();
    await fireEvent.mouseDown(container.querySelectorAll('.mention-item')[1]);
    expect(onChoose).toHaveBeenCalledWith(1);
  });
});
