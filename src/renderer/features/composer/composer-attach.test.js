import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.resetModules();
  document.body.innerHTML = '';
  delete globalThis.deck;
  localStorage.clear();
});

describe('composer attachments', () => {
  it('opens the attach dialog in the active project directory', async () => {
    const readDir = vi.fn().mockResolvedValue([]);
    globalThis.deck = {
      readDir,
      onSttStatus: vi.fn(),
      onDictInterim: vi.fn(),
      onDictFinal: vi.fn(),
      onDictPending: vi.fn(),
      onDictError: vi.fn(),
      onCaptureShortcut: vi.fn(),
    };
    document.body.innerHTML = '<div id="attach-mount"></div>';

    const [{ state }, { attachStore }, { runUiAction }, { initComposer }] = await Promise.all([
      import('../../entities/session/session.js'),
      import('../attach/model.svelte.js'),
      import('../shell/ui-actions.js'),
      import('./composer.js'),
    ]);
    state.projects = [{ id: 'project', dir: '/tmp/project' }];
    state.activeId = 'project';

    initComposer();
    await runUiAction('composer:attach');

    expect(readDir).toHaveBeenCalledWith('/tmp/project');
    expect(attachStore.open).toBe(true);
    expect(attachStore.current).toBe('/tmp/project');
  });
});
