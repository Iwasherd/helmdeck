import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/svelte';
import FileTree from './FileTree.svelte';
import { treeStore } from './model.svelte.js';

const reset = () => Object.assign(treeStore, {
  name: '', rootPath: '/p', root: [], error: '', cache: {}, expanded: {}, changed: [], selected: '',
});
beforeEach(reset);
afterEach(() => cleanup());

describe('FileTree', () => {
  it('renders root entries with file/dir icons', () => {
    treeStore.root = [
      { name: 'src', path: '/p/src', isDir: true },
      { name: 'a.js', path: '/p/a.js', isDir: false },
    ];
    const { container } = render(FileTree);
    const labels = [...container.querySelectorAll('.label')].map((l) => l.textContent);
    expect(labels).toEqual(['src', 'a.js']);
    expect(container.querySelector('#file-tree')).toBeTruthy();
  });

  it('applies git decoration: git-mod on changed file, git-dir on dir with changes', () => {
    treeStore.root = [
      { name: 'src', path: '/p/src', isDir: true },
      { name: 'a.js', path: '/p/a.js', isDir: false },
    ];
    treeStore.changed = ['a.js', 'src/x.js'];
    const { container } = render(FileTree);
    const rows = container.querySelectorAll('.tree-row');
    expect([...rows].find((r) => r.dataset.rel === 'src').className).toContain('git-dir');
    expect([...rows].find((r) => r.dataset.rel === 'a.js').className).toContain('git-mod');
  });

  it('clicking a file opens it and marks it selected', async () => {
    treeStore.root = [{ name: 'a.js', path: '/p/a.js', isDir: false }];
    const onOpenFile = vi.fn();
    const { container } = render(FileTree, { props: { onOpenFile } });
    await fireEvent.click(container.querySelector('.tree-row'));
    expect(onOpenFile).toHaveBeenCalledWith('/p/a.js');
    expect(treeStore.selected).toBe('/p/a.js');
  });

  it('clicking a dir toggles expansion and notifies onToggleDir', async () => {
    treeStore.root = [{ name: 'src', path: '/p/src', isDir: true }];
    const onToggleDir = vi.fn();
    const { container } = render(FileTree, { props: { onToggleDir } });
    await fireEvent.click(container.querySelector('.tree-row'));
    expect(treeStore.expanded.src).toBe(true);
    // the absolute path is forwarded so the orchestrator can re-scan the folder on open
    expect(onToggleDir).toHaveBeenCalledWith('src', true, '/p/src');
  });

  it('expanded dir renders cached children recursively', () => {
    treeStore.root = [{ name: 'src', path: '/p/src', isDir: true }];
    treeStore.expanded = { src: true };
    treeStore.cache = { '/p/src': [{ name: 'deep.js', path: '/p/src/deep.js', isDir: false }] };
    const { container } = render(FileTree);
    const labels = [...container.querySelectorAll('.label')].map((l) => l.textContent);
    expect(labels).toContain('deep.js');
  });

  it('lazy-loads children: expanding an uncached dir calls loadDir', async () => {
    treeStore.root = [{ name: 'src', path: '/p/src', isDir: true }];
    const loadDir = vi.fn();
    const { container } = render(FileTree, { props: { loadDir } });
    await fireEvent.click(container.querySelector('.tree-row'));
    expect(loadDir).toHaveBeenCalledWith('/p/src');
  });

  it('shows a root-level error', () => {
    treeStore.error = 'EACCES';
    const { container } = render(FileTree);
    expect(container.querySelector('.tree-row').textContent).toContain('EACCES');
  });
});
