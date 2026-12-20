import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/svelte';
import LibraryMenu from './LibraryMenu.svelte';

afterEach(() => cleanup());

describe('LibraryMenu', () => {
  it('kind drives the structural class prefix and renders an import footer', () => {
    const onImport = vi.fn();
    const { container } = render(LibraryMenu, {
      props: { kind: 'prompt', items: [{ id: '1', name: 'P', desc: 'd' }], importText: 'Import', onImport },
    });
    expect(container.querySelector('#prompts-list')).toBeTruthy();
    expect(container.querySelector('.prompt-row .prompt-name').textContent).toContain('P');
    expect(container.querySelector('.prompts-import')).toBeTruthy();
  });

  it('active behavior: default row + active agent badge', () => {
    const { container } = render(LibraryMenu, {
      props: {
        kind: 'agent',
        items: [{ id: 'a1', name: 'A', desc: 'd' }],
        activeId: 'a1',
        defaultRow: { name: 'Default', desc: 'none' },
      },
    });
    const rows = container.querySelectorAll('.agent-row');
    expect(rows[0].classList.contains('active')).toBe(false);
    expect(rows[1].classList.contains('active')).toBe(true);
    expect(rows[1].querySelector('.agent-on').textContent).toBe('active');
  });

  it('onPrimary receives the item, or null for the default row', async () => {
    const onPrimary = vi.fn();
    const { container } = render(LibraryMenu, {
      props: { kind: 'agent', items: [{ id: 'a1', name: 'A' }], defaultRow: { name: 'Default', desc: '' }, onPrimary },
    });
    const mains = container.querySelectorAll('.agent-main');
    await fireEvent.click(mains[0]);
    expect(onPrimary).toHaveBeenCalledWith(null);
    await fireEvent.click(mains[1]);
    expect(onPrimary).toHaveBeenCalledWith({ id: 'a1', name: 'A' });
  });
});
