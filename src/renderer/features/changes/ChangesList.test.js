import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/svelte';
import ChangesList from './ChangesList.svelte';
import { changesStore } from './model.svelte.js';
import { groupChanges } from '../../lib/changes-list.js';

beforeEach(() => Object.assign(changesStore, { folders: [], checked: [], selected: '' }));
afterEach(() => cleanup());

describe('ChangesList', () => {
  it('shows "No changes" when empty', () => {
    const { container } = render(ChangesList);
    expect(container.querySelector('.empty').textContent).toBe('No changes');
  });

  it('renders file rows with status letter, name and diff stat', () => {
    changesStore.folders = groupChanges(
      [{ path: 'src/a.js', status: 'M' }],
      new Map([['src/a.js', { added: 4, removed: 1 }]]),
    ).folders;
    const { container } = render(ChangesList);
    expect(container.querySelector('.st.M').textContent).toBe('M');
    expect(container.querySelector('.ch-file .file').textContent).toBe('a.js');
    expect(container.querySelector('.ch-add').textContent).toBe('+4');
    expect(container.querySelector('.ch-del').textContent).toBe('−1');
  });

  it('reflects checked state from the store', () => {
    changesStore.folders = groupChanges([{ path: 'src/a.js', status: 'M' }]).folders;
    changesStore.checked = ['src/a.js'];
    const { container } = render(ChangesList);
    expect(container.querySelector('.ch-file .ch-box').checked).toBe(true);
  });

  it('toggling a file checkbox fires onToggleFile with new state', async () => {
    changesStore.folders = groupChanges([{ path: 'src/a.js', status: 'M' }]).folders;
    const onToggleFile = vi.fn();
    const { container } = render(ChangesList, { props: { onToggleFile } });
    await fireEvent.click(container.querySelector('.ch-file .ch-box'));
    expect(onToggleFile).toHaveBeenCalledWith('src/a.js', true);
  });

  it('clicking a row opens the diff; right-click opens context menu', async () => {
    changesStore.folders = groupChanges([{ path: 'src/a.js', status: 'A' }]).folders;
    const onOpenDiff = vi.fn(); const onContextMenu = vi.fn();
    const { container } = render(ChangesList, { props: { onOpenDiff, onContextMenu } });
    await fireEvent.click(container.querySelector('.ch-file'));
    expect(onOpenDiff).toHaveBeenCalledWith(expect.objectContaining({ path: 'src/a.js', letter: 'A' }));
    await fireEvent.contextMenu(container.querySelector('.ch-file'));
    expect(onContextMenu).toHaveBeenCalled();
  });

  it('folder checkbox toggles all its files', async () => {
    changesStore.folders = groupChanges([
      { path: 'src/a.js', status: 'M' }, { path: 'src/b.js', status: 'M' },
    ]).folders;
    const onToggleFolder = vi.fn();
    const { container } = render(ChangesList, { props: { onToggleFolder } });
    await fireEvent.click(container.querySelector('.ch-folder .ch-box'));
    expect(onToggleFolder).toHaveBeenCalledWith(['src/a.js', 'src/b.js'], true);
  });

  it('groups nested repositories, selects one as a whole and collapses it', async () => {
    changesStore.folders = groupChanges([
      { path: 'api/src/a.js', status: 'M', repo: 'api', branch: 'main' },
      { path: 'web/b.js', status: 'M', repo: 'web', branch: 'dev' },
    ]).folders;
    const onToggleFolder = vi.fn();
    const { container } = render(ChangesList, { props: { onToggleFolder } });
    const headers = [...container.querySelectorAll('.ch-repo')];
    expect(headers.map((h) => h.querySelector('.ch-repo-name').textContent)).toEqual(['api', 'web']);
    expect(headers[1].querySelector('.ch-repo-branch').textContent).toBe('dev');
    await fireEvent.click(headers[0].querySelector('.ch-box'));
    expect(onToggleFolder).toHaveBeenCalledWith(['api/src/a.js'], true);
    await fireEvent.click(headers[0].querySelector('.ch-repo-toggle'));
    expect([...container.querySelectorAll('.ch-file .file')].map((f) => f.textContent)).toEqual(['b.js']);
  });
});
