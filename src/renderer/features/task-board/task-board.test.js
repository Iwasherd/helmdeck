import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/svelte';
import { flushSync } from 'svelte';
import { state, sessionState } from '../../entities/session/session.js';
import { composerStore } from '../composer/model.svelte.js';
import { send } from '../composer/composer.js';
import * as store from './task-board.svelte.js';
import TaskList from './TaskList.svelte';
import TaskHeader from './TaskHeader.svelte';
import { editorStore, saveEditor } from '../../shared/ui/editor.svelte.js';

const task = (patch = {}) => ({
  id: 't1', key: 'ABC-1', title: 'Bank filter', url: '', summary: 'The API is ready.',
  steps: ['Analyze', 'Implement', 'Close'], step: 0, state: 'active', pinned: false, messageCount: 0, ...patch,
});

// The store subscribes when it loads, so the bridge must exist before the imports.
const { bridge } = vi.hoisted(() => {
  const mock = { onBoardChanged: (cb) => { mock.changed = cb; } };
  globalThis.deck = mock;
  localStorage.setItem('deck.kbAutoInject', 'off');
  return { bridge: mock };
});

let board;
const changed = (...args) => bridge.changed(...args);

beforeEach(async () => {
  board = { tasks: [task(), task({ id: 't2', key: 'ABC-2', title: 'Mapping', state: 'waiting' })], currentTaskId: '' };
  const change = (id, patch) => {
    board = { ...board, tasks: board.tasks.map((row) => (row.id === id ? { ...row, ...patch } : row)) };
    return board;
  };
  Object.assign(bridge, {
    boardTasks: vi.fn(async () => board),
    boardMessages: vi.fn(async () => [{ id: 'm1', role: 'assistant', text: 'Stored answer', ts: 1 }]),
    updateBoardTask: vi.fn(async (_project, id, patch) => change(id, patch)),
    sendMessage: vi.fn(async () => ({ ok: true })),
  });
  state.projects = [{ id: 'p1', name: 'Project', dir: '/tmp/p1' }];
  state.activeId = 'p1';
  Object.assign(sessionState('p1'), { running: true, busy: false, requestQueue: [] });
  store.switchBoardProject(null);
  store.switchBoardProject('p1');
  await vi.waitFor(() => expect(store.boardStore.tasks).toHaveLength(2));
});

afterEach(cleanup);

describe('desktop task board', () => {
  it('lists tasks by state and opens the clicked one', async () => {
    render(TaskList);
    expect(screen.getByText('In progress')).toBeTruthy();
    expect(screen.getByText('Waiting for others')).toBeTruthy();
    await fireEvent.click(screen.getByText('Bank filter'));
    expect(store.openTask().id).toBe('t1');
    await vi.waitFor(() => expect(store.taskRecords([])).toEqual([
      expect.objectContaining({ cls: 'assistant', text: 'Stored answer' }),
    ]));
  });

  it('moves the open task to the last step and closes it', async () => {
    store.showTask('t1');
    render(TaskHeader);
    await fireEvent.click(screen.getByText('Next step'));
    await vi.waitFor(() => expect(store.openTask().step).toBe(1));
    flushSync();
    await fireEvent.click(screen.getByText('Next step'));
    await vi.waitFor(() => expect(store.openTask().step).toBe(2));
    flushSync();
    expect(screen.queryByText('Next step')).toBeNull();
    await fireEvent.click(screen.getByText('Done'));
    await vi.waitFor(() => expect(store.openTask().state).toBe('done'));
  });

  it('sends a message with the open task and a plain one without it', async () => {
    store.showTask('t1');
    composerStore.text = 'Check it';
    await send();
    expect(deck.sendMessage).toHaveBeenLastCalledWith('p1', 'Check it', expect.objectContaining({ taskId: 't1', text: 'Check it' }));
    store.closeTask();
    sessionState('p1').busy = false;
    composerStore.text = 'Hello';
    await send();
    expect(deck.sendMessage).toHaveBeenLastCalledWith('p1', 'Hello', expect.objectContaining({ taskId: '', text: 'Hello' }));
  });

  it('sends an action and an own prompt in the open task and keeps the draft', async () => {
    changed('p1', { ...board, tasks: [task({ actions: [{ label: 'Message to Anna', prompt: 'Draft it' }] })], prompts: [{ id: 'q1', label: 'Status', prompt: 'Write a status' }] });
    store.showTask('t1');
    render(TaskHeader);
    composerStore.text = 'My draft';
    for (const [label, prompt] of [['Message to Anna', 'Draft it'], ['Status', 'Write a status']]) {
      sessionState('p1').busy = false;
      await fireEvent.click(screen.getByText(label));
      await vi.waitFor(() => expect(deck.sendMessage).toHaveBeenLastCalledWith('p1', prompt, expect.objectContaining({ taskId: 't1', text: prompt })));
    }
    expect(composerStore.text).toBe('My draft');
    composerStore.text = '';
  });

  it('saves a new prompt from the dialog', async () => {
    bridge.saveBoardPrompt = vi.fn(async (_project, prompt) => ({ ...board, prompts: [{ ...prompt, id: 'q1' }] }));
    store.showTask('t1');
    render(TaskHeader);
    await fireEvent.click(screen.getByText('Prompt'));
    Object.assign(editorStore, { name: 'Status', body: 'Write a status' });
    saveEditor();
    expect(await screen.findByText('Status')).toBeTruthy();
    expect(bridge.saveBoardPrompt).toHaveBeenCalledWith('p1', { id: undefined, label: 'Status', prompt: 'Write a status' });
  });

  it('shows the live answer only in its own task and pending cards in every task', () => {
    const live = { id: 1, kind: 'bubble', cls: 'assistant', text: 'Typing', streaming: true };
    const ask = { id: 2, kind: 'perm', resolved: null };
    const records = [{ id: 0, kind: 'bubble', cls: 'user', text: 'Other' }, live, ask, { id: 3, kind: 'perm', resolved: 'Allowed' }];
    store.showTask('t1');
    expect(store.taskRecords(records)).toEqual([ask]);
    changed('p1', { ...board, currentTaskId: 't1' });
    expect(store.taskRecords(records)).toEqual([live, ask]);
  });

  it('ignores another project and leaves a task that was removed on the phone', () => {
    store.showTask('t1');
    changed('p2', { tasks: [], currentTaskId: '' });
    expect(store.openTask().id).toBe('t1');
    changed('p1', { tasks: [board.tasks[1]], currentTaskId: '' });
    expect(store.boardStore.openId).toBe('');
  });
});
