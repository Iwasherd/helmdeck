import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

  it('lets the agent move a task and keeps every move in its history', () => {
    publish([{ key: 'A-1', title: 'Old', summary: 'one', steps: ['Plan', 'Build'] }]);
    const [{ id }] = tasks();
    board.update(P, id, { pinned: true });
    publish([{ key: 'a-1', title: 'New', summary: 'two', step: 2, note: 'Plan approved' }]);
    expect(tasks()).toEqual([expect.objectContaining({ id, title: 'New', summary: 'two', step: 1, state: 'active', pinned: true })]);
    publish([{ key: 'A-1', summary: 'three' }]); // no move and no note
    board.update(P, id, { state: 'waiting' });
    publish([{ key: 'A-1', state: 'done', note: 'Released' }]);
    expect(tasks()).toEqual([expect.objectContaining({ step: 1, state: 'done', pinned: false })]);
    expect(board.messages(P, id).map(({ role, text }) => [role, text])).toEqual([
      ['info', 'Step 2 of 2: Build — Plan approved'],
      ['info', 'Step 2 of 2: Build (waiting)'],
      ['info', 'Done — Released'],
    ]);
  });

  it('finds a task by its title when the key appears later or is left out', () => {
    publish([{ title: 'Loose ends' }]);
    publish([{ key: 'loose-ends', title: 'Loose ends', step: 2 }]);
    publish([{ title: 'loose ends', step: 3 }]);
    expect(tasks()).toEqual([expect.objectContaining({ key: 'loose-ends', step: 2 })]);
    publish([{ key: 'other', title: 'Loose ends' }]);
    expect(tasks()).toHaveLength(2);
  });

  it('writes the memory of each task to its own file', () => {
    publish([{ key: 'A-1', title: 'Bank filter', summary: 'API is ready', steps: ['Plan', 'Build'] }, { key: 'A-2', state: 'done' }]);
    const [a, b] = tasks();
    const read = (name) => readFileSync(join(board.memoryDir(P), name), 'utf8');
    expect(read('index.md')).toBe(`# Open tasks\n- A-1 — Bank filter · Step 1 of 2: Plan · ${a.id}.md\n\n# Done\n- A-2 · Done · ${b.id}.md\n`);
    board.beginTurn(P, a.id, { id: 'm1', text: 'Start it' });
    publish([{ key: 'A-1', step: 2, note: 'Branch bank-filter' }], 'Started.');
    const text = read(`${a.id}.md`);
    expect(text).toContain('## Known so far\nAPI is ready');
    expect(text).toMatch(/## History \(UTC\)\n- \S+ \S+ Step 2 of 2: Build — Branch bank-filter\n/);
    expect(text).toMatch(/### user .*\nStart it\n\n### assistant .*\nStarted\./);
    // A board that is older than this feature gets its files on the first use.
    rmSync(board.memoryDir(P), { recursive: true });
    expect(existsSync(join(createTaskBoard(dir).memoryDir(P), `${a.id}.md`))).toBe(true);
    board.remove(P, b.id);
    expect(existsSync(join(board.memoryDir(P), `${b.id}.md`))).toBe(false);
  });

  it('puts an exchange of the project chat into the one task that it moved', () => {
    publish([{ key: 'A-1' }, { key: 'A-2' }]);
    const [a, b] = tasks();
    board.beginTurn(P, '', { id: 'm1', text: 'What is new?' });
    board.handleEvent(P, answer('Nothing'));
    publish([{ key: 'A-1', summary: 'x' }, { key: 'A-2', summary: 'y' }], 'Both are updated.');
    expect([a, b].map(({ id }) => board.messages(P, id).length)).toEqual([0, 0]);
    board.beginTurn(P, '', { id: 'm2', text: 'Finish A-1' });
    publish([{ key: 'A-1', step: 2 }], 'Finished.');
    expect(board.messages(P, a.id).map(({ role, text }) => [role, text])).toEqual([
      ['info', 'Step 2 of 4: Do'], ['user', 'Finish A-1'], ['assistant', 'Finished.'],
    ]);
    expect(board.messages(P, b.id)).toEqual([]);
  });

  it('drops old talk before the history of a long task', () => {
    publish([{ key: 'A-1' }]);
    const [{ id }] = tasks();
    publish([{ key: 'A-1', step: 2 }]);
    for (let index = 0; index < 505; index += 1) board.beginTurn(P, id, { id: `m${index}`, text: `Message ${index}` });
    const messages = board.messages(P, id);
    expect(messages).toHaveLength(500);
    expect([messages[0].text, messages[1].text, messages.at(-1).text]).toEqual(['Step 2 of 4: Do', 'Message 6', 'Message 504']);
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
    expect(card).toBe(`[Helmdeck task: A-1 — Bank filter]\nStep 1 of 2: Plan\nKnown so far: API is ready\nFull history: ${join(dir, P, `${id}.md`)}\n[Message about this task]`);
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
