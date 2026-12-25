import { beforeEach, describe, expect, it, vi } from 'vitest';
import { state, sessionState } from '../../entities/session/session.js';
import { composerStore } from './model.svelte.js';
import { runUiAction } from '../shell/ui-actions.js';
import { initComposer, send } from './composer.js';

const on = {};
let finishRecording;

globalThis.deck = {
  onSttStatus: vi.fn(),
  onDictInterim: vi.fn(),
  onDictFinal: (cb) => { on.final = cb; },
  onDictPending: vi.fn(),
  onDictError: vi.fn(),
  updateProject: vi.fn(async () => {}),
};
document.body.innerHTML = '<div id="attach-mount"></div><textarea id="input"></textarea><button id="mic-btn"></button><div id="stt-status"></div>';
initComposer();

describe('composer dictation', () => {
  beforeEach(async () => {
    localStorage.setItem('deck.kbAutoInject', 'off');
    deck.sendMessage = vi.fn(async () => {});
    deck.dictStart = vi.fn(async () => ({ capture: 'native' }));
    deck.dictStop = vi.fn(() => new Promise((resolve) => { finishRecording = resolve; }));
    state.projects = [{ id: 'p', dir: '/repo' }, { id: 'other', dir: '/other' }];
    state.activeId = 'p';
    state.sessions.clear();
    sessionState('p').running = true;
    composerStore.text = '';
    composerStore.sending = false;
    await runUiAction('composer:mic');
    on.final({ id: 0, text: 'draft' });
  });

  it('sends the refined text when the user sends during the recording', async () => {
    const sent = send();
    expect(await send()).toBe(false);
    await vi.waitFor(() => expect(deck.dictStop).toHaveBeenCalledTimes(1));
    expect(deck.sendMessage).not.toHaveBeenCalled();
    on.final({ id: 0, text: 'refined' });
    finishRecording();
    expect(await sent).toBe(true);
    expect(JSON.stringify(deck.sendMessage.mock.calls)).toContain('refined');
    expect(composerStore.text).toBe('');
  });

  it('does not overwrite a manual edit with late text', async () => {
    const stopped = runUiAction('composer:mic');
    composerStore.text = 'draft with my edit';
    on.final({ id: 0, text: 'refined' });
    await vi.waitFor(() => expect(deck.dictStop).toHaveBeenCalled());
    finishRecording();
    await stopped;
    expect(composerStore.text).toBe('draft with my edit');
  });

  it('keeps the text as a draft when the user leaves the project before it is final', async () => {
    const sent = send();
    await vi.waitFor(() => expect(deck.dictStop).toHaveBeenCalled());
    sessionState('p').draft = composerStore.text;
    state.activeId = 'other';
    on.final({ id: 0, text: 'refined' });
    finishRecording();
    expect(await sent).toBe(false);
    expect(sessionState('p').draft).toBe('refined');
    expect(deck.sendMessage).not.toHaveBeenCalled();
  });
});
