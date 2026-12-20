import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/svelte';
import AttachDialog from './AttachDialog.svelte';
import { attachStore } from './model.svelte.js';

beforeEach(() => Object.assign(attachStore, { open: true, current: '/home', entries: [], showHidden: false, selected: [], query: '', recent: [] }));
afterEach(() => cleanup());

describe('AttachDialog', () => {
  it('shows directories, media, and text files', () => {
    attachStore.entries = [
      { name: 'pics', path: '/home/pics', isDir: true },
      { name: 'a.png', path: '/home/a.png', isDir: false },
      { name: 'notes.txt', path: '/home/notes.txt', isDir: false },
    ];
    const { getByText, queryByText } = render(AttachDialog);
    expect(getByText('pics')).toBeTruthy();
    expect(getByText('a.png')).toBeTruthy();
    expect(getByText('notes.txt')).toBeTruthy();
  });

  it('selecting files and Attach fires onAttach with the paths', async () => {
    attachStore.entries = [{ name: 'a.png', path: '/home/a.png', isDir: false }];
    const onAttach = vi.fn();
    const { getByText } = render(AttachDialog, { props: { onAttach } });
    await fireEvent.click(getByText('a.png'));
    expect(getByText('1 selected')).toBeTruthy();
    await fireEvent.click(getByText('Attach'));
    expect(onAttach).toHaveBeenCalledWith(['/home/a.png']);
    expect(attachStore.open).toBe(false);
  });

  it('double-clicking a file attaches it immediately', async () => {
    attachStore.entries = [{ name: 'a.png', path: '/home/a.png', isDir: false }];
    const onAttach = vi.fn();
    const { getByText } = render(AttachDialog, { props: { onAttach } });
    await fireEvent.dblClick(getByText('a.png'));
    expect(onAttach).toHaveBeenCalledWith(['/home/a.png']);
    expect(attachStore.open).toBe(false);
  });

  it('search query filters the visible files', () => {
    attachStore.entries = [
      { name: 'logo.png', path: '/home/logo.png', isDir: false },
      { name: 'photo.jpg', path: '/home/photo.jpg', isDir: false },
    ];
    attachStore.query = 'logo';
    const { getByText, queryByText } = render(AttachDialog);
    expect(getByText('logo.png')).toBeTruthy();
    expect(queryByText('photo.jpg')).toBeNull();
  });

  it('sorts newest entries first', () => {
    attachStore.entries = [
      { name: 'old.png', path: '/home/old.png', isDir: false, mtimeMs: 10 },
      { name: 'new.png', path: '/home/new.png', isDir: false, mtimeMs: 30 },
      { name: 'mid.png', path: '/home/mid.png', isDir: false, mtimeMs: 20 },
    ];
    const { container } = render(AttachDialog);
    const names = [...container.querySelectorAll('.at-name')].map((el) => el.textContent);
    expect(names).toEqual(['new.png', 'mid.png', 'old.png']);
  });
});
