import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/svelte';
import OpenProjectDialog from './OpenProjectDialog.svelte';
import { openProjectStore } from './model.svelte.js';

beforeEach(() => Object.assign(openProjectStore, { open: true, current: '/home', entries: [], showHidden: false }));
afterEach(() => cleanup());

describe('OpenProjectDialog', () => {
  it('lists folders, hides dotfiles, marks projects', () => {
    openProjectStore.entries = [
      { name: 'work', path: '/home/work', isDir: true },
      { name: '.cache', path: '/home/.cache', isDir: true },
    ];
    const { getByText, queryByText } = render(OpenProjectDialog, { props: { isProject: (p) => p === '/home/work' } });
    expect(getByText('work')).toBeTruthy();
    expect(queryByText('.cache')).toBeNull();      // hidden by default
    expect(getByText('project')).toBeTruthy();      // badge for the known project dir
  });

  it('show hidden reveals dotfiles', async () => {
    openProjectStore.entries = [{ name: '.cache', path: '/home/.cache', isDir: true }];
    const { getByLabelText, getByText } = render(OpenProjectDialog);
    await fireEvent.click(getByLabelText(/show hidden/));
    expect(getByText('.cache')).toBeTruthy();
  });

  it('Open this folder fires onOpen with the current dir and closes', async () => {
    const onOpen = vi.fn();
    const { getByText } = render(OpenProjectDialog, { props: { onOpen } });
    await fireEvent.click(getByText('Open this folder'));
    expect(onOpen).toHaveBeenCalledWith('/home');
    expect(openProjectStore.open).toBe(false);
  });
});
