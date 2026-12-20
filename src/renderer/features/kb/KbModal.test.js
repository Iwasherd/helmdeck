import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/svelte';
import KbModal from './KbModal.svelte';
import { kbStore } from './model.svelte.js';

beforeEach(() => { kbStore.entries = []; kbStore.editing = null; });
afterEach(() => cleanup());

describe('KbModal', () => {
  it('shows empty list + placeholder detail when nothing loaded', () => {
    const { container } = render(KbModal);
    expect(container.querySelector('#kb-list .kb-empty').textContent).toBe('No entries.');
    expect(container.querySelector('#kb-detail .kb-empty').textContent).toContain('Select an entry');
  });

  it('renders list items with scope and tags, and selecting fires onSelect', async () => {
    kbStore.entries = [{ id: 'e1', title: 'Alpha', scope: 'project', tags: ['x', 'y'], snippet: 'hi' }];
    const onSelect = vi.fn();
    const { container } = render(KbModal, { props: { onSelect } });
    expect(container.querySelector('.kb-item-title').textContent).toBe('Alpha');
    expect(container.querySelector('.kb-scope.project')).toBeTruthy();
    expect(container.querySelectorAll('.kb-tag').length).toBe(2);
    await fireEvent.click(container.querySelector('.kb-item'));
    expect(onSelect).toHaveBeenCalledWith('e1');
  });

  it('highlights the active entry', () => {
    kbStore.entries = [{ id: 'e1', title: 'A', scope: 'project' }, { id: 'e2', title: 'B', scope: 'global' }];
    kbStore.editing = { id: 'e2', title: 'B', scope: 'global' };
    const { container } = render(KbModal);
    const items = container.querySelectorAll('.kb-item');
    expect(items[0].classList.contains('active')).toBe(false);
    expect(items[1].classList.contains('active')).toBe(true);
  });

  it('populates the form from editing and Save emits a normalized entry', async () => {
    kbStore.editing = { id: 'e1', title: 'T', scope: 'global', type: 'decision', tags: ['a', 'b'], body: 'B' };
    const onSave = vi.fn().mockResolvedValue(undefined);
    const { container, getByText } = render(KbModal, { props: { onSave } });
    expect(container.querySelector('.kb-f').value).toBe('T'); // title input
    await fireEvent.click(getByText('Save'));
    expect(onSave).toHaveBeenCalledWith({ id: 'e1', title: 'T', scope: 'global', type: 'decision', tags: ['a', 'b'], body: 'B' });
  });

  it('a new (id:null) entry shows no Delete button; existing shows Delete', async () => {
    kbStore.editing = { id: null, title: '', scope: 'project', type: 'note', tags: [], body: '' };
    const onDelete = vi.fn();
    const { container, queryByText, rerender } = render(KbModal, { props: { onDelete } });
    expect(queryByText('Delete')).toBeNull();
    kbStore.editing = { id: 'e9', title: 'X', scope: 'project', type: 'note', tags: [], body: '' };
    await rerender({ onDelete });
    await fireEvent.click(queryByText('Delete'));
    expect(onDelete).toHaveBeenCalledWith('e9');
  });
});
