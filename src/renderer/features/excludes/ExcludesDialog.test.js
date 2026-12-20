import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/svelte';
import ExcludesDialog from './ExcludesDialog.svelte';
import { excludesStore } from './model.svelte.js';

beforeEach(() => Object.assign(excludesStore, { open: true, projectId: 'p1', list: [] }));
afterEach(() => cleanup());

describe('ExcludesDialog', () => {
  it('empty state', () => {
    const { getByText } = render(ExcludesDialog);
    expect(getByText(/Empty\./)).toBeTruthy();
  });

  it('renders paths and calls onRestore on click', async () => {
    excludesStore.list = ['src/secret.js'];
    const onRestore = vi.fn();
    const { container, getByText } = render(ExcludesDialog, { props: { onRestore } });
    expect(getByText('src/secret.js')).toBeTruthy();
    await fireEvent.click(container.querySelector('#ex-list button'));
    expect(onRestore).toHaveBeenCalledWith('src/secret.js');
  });
});
