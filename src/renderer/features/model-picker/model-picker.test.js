import { beforeEach, describe, expect, it, vi } from 'vitest';
import { state, sessionState } from '../../entities/session/session.js';
import { chatHeader } from '../chat/model.svelte.js';
import deck from '../../shared/ipc/deck.js';
import { promptMenu } from '../../shared/ui/context-menu.svelte.js';
import { initModelPicker, renderModelChip, setModel } from './model-picker.js';
import { addInfo } from '../chat/ledger.js';

const { actions } = vi.hoisted(() => ({ actions: {} }));
vi.mock('../../shared/ipc/deck.js', () => ({ default: {
  engineModels: vi.fn(), updateProject: vi.fn(), setSessionModel: vi.fn(),
  onProjectModelChanged: vi.fn(),
} }));
vi.mock('../chat/ledger.js', () => ({ addInfo: vi.fn() }));
vi.mock('../../shared/ui/context-menu.svelte.js', () => ({ promptMenu: vi.fn() }));
vi.mock('../shell/ui-actions.js', () => ({ registerUiActions: (handlers) => Object.assign(actions, handlers) }));

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}
const click = () => actions['model:pick']({ stopPropagation() {}, currentTarget: document.createElement('button') });

beforeEach(() => {
  vi.clearAllMocks();
  state.projects = [
    { id: 'claude', engine: 'claude', model: 'sonnet' },
    { id: 'codex', engine: 'codex', codexModel: 'gpt-test', codexEffort: 'high' },
  ];
  state.activeId = 'claude';
  state.sessions.clear();
  initModelPicker();
});

describe('model picker project/engine isolation', () => {
  it('does not save or announce an unsupported live Claude model', async () => {
    sessionState('claude').running = true;
    renderModelChip(state.projects[0]);
    const label = chatHeader.model;
    deck.setSessionModel.mockRejectedValueOnce(new Error('Claude Code 2.1.280 or newer is required'));
    expect(await setModel('claude-opus-5-5')).toBe(false);
    expect(state.projects[0].model).toBe('sonnet');
    expect(chatHeader.model).toBe(label);
    expect(deck.updateProject).not.toHaveBeenCalled();
    expect(addInfo).toHaveBeenCalledWith('claude', expect.stringContaining('2.1.280 or newer'));
  });

  it('treats a missing/replaced session as a failed model change', async () => {
    sessionState('claude').running = true;
    deck.setSessionModel.mockResolvedValueOnce(false);
    expect(await setModel('opus')).toBe(false);
    expect(deck.updateProject).not.toHaveBeenCalled();
    expect(state.projects[0].model).toBe('sonnet');
  });

  it('only saves and displays the model after the live SDK accepts it', async () => {
    sessionState('claude').running = true;
    const control = deferred();
    deck.setSessionModel.mockReturnValueOnce(control.promise);
    const pending = setModel('opus');
    expect(deck.updateProject).not.toHaveBeenCalled();
    expect(state.projects[0].model).toBe('sonnet');
    control.resolve(true);
    expect(await pending).toBe(true);
    expect(deck.updateProject).toHaveBeenCalledWith('claude', { model: 'opus' });
    expect(state.projects[0].model).toBe('opus');
  });

  it('does not claim a model switch during an in-progress turn', async () => {
    sessionState('claude').running = true;
    sessionState('claude').busy = true;
    expect(await setModel('opus')).toBe(false);
    expect(deck.setSessionModel).not.toHaveBeenCalled();
    expect(deck.updateProject).not.toHaveBeenCalled();
    expect(state.projects[0].model).toBe('sonnet');
  });
  it('reflects model changes made on a phone without switching projects', () => {
    const onChanged = deck.onProjectModelChanged.mock.calls.at(-1)[0];
    onChanged({ id: 'claude', engine: 'claude', model: 'opus' });
    expect(state.projects[0].model).toBe('opus');
    expect(chatHeader.model).toContain('Opus');
    const activeLabel = chatHeader.model;
    onChanged({ id: 'codex', codexModel: 'new-model' });
    expect(state.projects[1].codexModel).toBe('new-model');
    expect(chatHeader.model).toBe(activeLabel);
  });
  it('does not replace the active chip when an old project finishes saving', async () => {
    const save = deferred();
    deck.updateProject.mockReturnValueOnce(save.promise);
    const pending = setModel('opus');
    state.activeId = 'codex';
    renderModelChip(state.projects[1]);
    const label = chatHeader.model;
    save.resolve();
    await pending;
    expect(chatHeader.model).toBe(label);
    expect(label).toContain('gpt-test');
  });

  it('uses the current project record instead of a stale engine snapshot', () => {
    const old = state.projects[0];
    state.projects[0] = { ...old, engine: 'codex', codexModel: 'gpt-new' };
    renderModelChip(old);
    expect(chatHeader.model).toContain('gpt-new');
  });

  it.each(['claude', 'codex'])('discards late %s model lists after a project switch', async (engine) => {
    state.activeId = engine;
    const request = deferred();
    deck.engineModels.mockReturnValueOnce(request.promise);
    const pending = click();
    state.activeId = engine === 'claude' ? 'codex' : 'claude';
    request.resolve([{ id: 'late-model' }]);
    await pending;
    expect(promptMenu).not.toHaveBeenCalled();
  });

  it.each(['claude', 'codex'])('discards a %s selection after switching engines', async (engine) => {
    state.activeId = engine;
    deck.engineModels.mockResolvedValueOnce([{ id: 'test-model' }]);
    const choice = deferred();
    promptMenu.mockReturnValueOnce(choice.promise);
    const pending = click();
    await vi.waitFor(() => expect(promptMenu).toHaveBeenCalled());
    state.projects.find((p) => p.id === engine).engine = engine === 'claude' ? 'codex' : 'claude';
    choice.resolve('model:test-model');
    await pending;
    expect(deck.updateProject).not.toHaveBeenCalled();
  });
});
