import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/svelte';
import PromptsMenu from './PromptsMenu.svelte';
import { promptsStore } from './model.svelte.js';

beforeEach(() => { promptsStore.list = []; });
afterEach(() => cleanup());

describe('PromptsMenu', () => {
  it('shows empty hint and the import row when no prompts', () => {
    const { container } = render(PromptsMenu);
    expect(container.querySelector('.prompts-empty')).toBeTruthy();
    expect(container.querySelector('.prompts-import')).toBeTruthy();
  });

  it('renders rows with name, github badge and desc fallback to body', () => {
    promptsStore.list = [{ id: '1', name: 'Refactor', source: 'github', body: 'do the thing' }];
    const { container } = render(PromptsMenu);
    expect(container.querySelector('.prompt-name').textContent).toContain('Refactor');
    expect(container.querySelector('.prompt-src').textContent).toBe('github');
    expect(container.querySelector('.prompt-desc').textContent).toBe('do the thing');
  });

  it('clicking the row inserts, edit button edits, import row imports', async () => {
    promptsStore.list = [{ id: '1', name: 'P', desc: 'd', body: 'b' }];
    const onInsert = vi.fn(); const onEdit = vi.fn(); const onImport = vi.fn();
    const { container } = render(PromptsMenu, { props: { onInsert, onEdit, onImport } });
    await fireEvent.click(container.querySelector('.prompt-main'));
    expect(onInsert).toHaveBeenCalledWith(promptsStore.list[0]);
    await fireEvent.click(container.querySelector('.prompt-edit'));
    expect(onEdit).toHaveBeenCalledWith(promptsStore.list[0]);
    await fireEvent.click(container.querySelector('.prompts-import'));
    expect(onImport).toHaveBeenCalled();
  });
});
