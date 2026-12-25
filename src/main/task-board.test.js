import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { splitTaskBlocks, stripTaskCard } from '../shared/task-block.js';
import { createTaskBoard } from './task-board.js';

const P = 'project-1';
const answer = (text, extra = {}) => ({ type: 'assistant', message: { content: [{ type: 'text', text }] }, ...extra });
const block = (rows) => `\`\`\`tasks\n${JSON.stringify(rows)}\n\`\`\``;

let dir; let board; let onChange;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'deck-board-'));
  onChange = vi.fn();
  board = createTaskBoard(dir, { onChange });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const publish = (rows, text = '') => board.handleEvent(P, answer(`${text}\n\n${block(rows)}`));
const tasks = () => board.snapshot(P).tasks;

describe('task blocks', () => {
  it('takes tasks out of the text and keeps other code blocks', () => {
    const js = '```js\nconst a = 1;\n```';
    expect(splitTaskBlocks(`Before\n\n${block([{ key: 'A-1' }])}\n\nAfter\n\n${js}`)).toEqual({
      rows: [{ key: 'A-1' }],
      text: `Before\n\nAfter\n\n${js}`,
    });
  });

  it('ignores broken JSON, rows without a name and a block that is still being written', () => {
    expect(splitTaskBlocks('```tasks\n[{]\n```').rows).toEqual([]);
    expect(splitTaskBlocks(block([{ summary: 'x' }, null, 'text'])).rows).toEqual([]);
    expect(splitTaskBlocks('```tasks\n[{"key":"A-1"}]').rows).toEqual([]);
  });
});

describe('task board', () => {
  it('adds tasks from an answer and restores them after a restart', () => {
    publish([
      { key: 'A-1', title: 'Bank filter', url: 'https://t.example/A-1', summary: 'API is ready', steps: ['Plan', 'Build'], step: 2 },
      { title: 'No key', url: 'javascript:alert(1)', state: 'waiting' },
    ]);
    expect(tasks()).toEqual([
      expect.objectContaining({ key: 'A-1', title: 'Bank filter', steps: ['Plan', 'Build'], step: 1, state: 'active', pinned: false, messageCount: 0 }),
      expect.objectContaining({ key: '', title: 'No key', url: '', state: 'waiting', step: 0 }),
    ]);
    expect(createTaskBoard(dir).snapshot(P).tasks).toEqual(tasks());
  });

  it('lets the agent refresh facts but never move or reopen a task', () => {
    publish([{ key: 'A-1', title: 'Old', summary: 'one', steps: ['Plan', 'Build'] }]);
    const [{ id }] = tasks();
    board.update(P, id, { step: 1 });
    board.update(P, id, { state: 'done' });
    publish([{ key: 'a-1', title: 'New', summary: 'two', step: 1, state: 'active' }]);
    expect(tasks()).toEqual([expect.objectContaining({ id, title: 'New', summary: 'two', step: 1, state: 'done' })]);
  });

  it('offers the actions of the current step and a draft message when there are none', () => {
    const actions = [
      { step: 2, label: 'Message to Anna', prompt: 'Draft a message to Anna' },
      { label: 'Any step', prompt: 'Check it' },
      { step: 1, label: 'No text' },
    ];
    publish([{ key: 'A-1', steps: ['Plan', 'Hand over'], actions }, { key: 'A-2' }]);
    const labels = () => tasks().map((task) => task.actions.map((action) => action.label));
    expect(labels()).toEqual([['Any step'], ['Draft a message']]);
    board.update(P, tasks()[0].id, { step: 1 });
    expect(labels()[0]).toEqual(['Message to Anna', 'Any step']);
    publish([{ key: 'A-1', summary: 'New fact' }]);
    expect(labels()[0]).toEqual(['Message to Anna', 'Any step']);
    publish([{ key: 'A-1', steps: ['Plan', 'Build', 'Hand over'] }]);
    expect(labels()[0]).toEqual(['Draft a message']);
  });

  it('keeps the prompts of the user next to the tasks', () => {
    publish([{ key: 'A-1' }]);
    const [{ id }] = board.savePrompt(P, { label: 'Status', prompt: 'Write a status' }).prompts;
    board.savePrompt(P, { id, label: 'Status', prompt: 'Write a short status' });
    publish([{ key: 'A-2' }]);
    const restored = createTaskBoard(dir);
    expect(restored.snapshot(P)).toMatchObject({
      tasks: [{ key: 'A-1' }, { key: 'A-2' }],
      prompts: [{ id, label: 'Status', prompt: 'Write a short status' }],
    });
    expect(() => restored.savePrompt(P, { label: 'Empty', prompt: ' ' })).toThrow('needs a name');
    expect(restored.removePrompt(P, id)).toMatchObject({ tasks: [{}, {}], prompts: [] });
  });

  it('keeps one pinned task and unpins a finished one', () => {
    publish([{ key: 'A-1' }, { key: 'A-2' }]);
    const [a, b] = tasks();
    board.update(P, a.id, { pinned: true });
    board.update(P, b.id, { pinned: true });
    expect(tasks().map((task) => task.pinned)).toEqual([false, true]);
    board.update(P, b.id, { state: 'done' });
    expect(tasks().map((task) => task.pinned)).toEqual([false, false]);
  });

  it('keeps the conversation of a task apart from the project chat', () => {
    publish([{ key: 'A-1', title: 'Bank filter', summary: 'API is ready', steps: ['Plan', 'Build'] }]);
    const [{ id }] = tasks();
    const card = board.beginTurn(P, id, { id: 'm1', text: 'Write the comment' });
    expect(card).toBe('[Helmdeck task: A-1 — Bank filter]\nStep 1 of 2: Plan\nKnown so far: API is ready\n[Message about this task]');
    expect(stripTaskCard(`${card}\n\nFix it`)).toBe('Fix it');
    expect(stripTaskCard('Fix it')).toBe('Fix it');
    board.beginTurn(P, id, { id: 'm1', text: 'Write the comment' }); // a retry of the same message
    board.handleEvent(P, answer('subagent', { parent_tool_use_id: 't1' }));
    board.handleEvent(P, { type: 'assistant', message: { phase: 'commentary', content: [{ type: 'text', text: 'Looking…' }] } });
    board.handleEvent(P, answer(`Done.\n\n${block([{ key: 'A-1', summary: 'Comment sent' }])}`));
    expect(board.snapshot(P).currentTaskId).toBe(id);
    board.beginTurn(P, '');
    board.handleEvent(P, answer('Other topic'));
    expect(board.messages(P, id).map(({ role, text }) => [role, text])).toEqual([
      ['user', 'Write the comment'], ['assistant', 'Done.'],
    ]);
    expect(tasks()[0].summary).toBe('Comment sent');
    expect(board.snapshot(P).currentTaskId).toBe('');
  });

  it('removes a task, reports a missing one and does not overwrite a damaged board', () => {
    publish([{ key: 'A-1' }]);
    const [{ id }] = tasks();
    expect(board.remove(P, id).tasks).toEqual([]);
    expect(() => board.update(P, id, { step: 1 })).toThrow('no longer on the board');
    expect(() => board.snapshot('../x')).toThrow('Invalid project id');
    writeFileSync(join(dir, 'broken.json'), '{');
    expect(() => createTaskBoard(dir).snapshot('broken')).toThrow();
    expect(readFileSync(join(dir, 'broken.json'), 'utf8')).toBe('{');
  });
});
