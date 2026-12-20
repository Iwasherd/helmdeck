import { describe, it, expect } from 'vitest';
import { buildTaskList, activeCount, TASK_ACTIVE } from './tasks.js';

describe('tasks logic', () => {
  it('TASK_ACTIVE = running/pending/paused', () => {
    expect([...TASK_ACTIVE].sort()).toEqual(['paused', 'pending', 'running']);
  });

  it('buildTaskList: Map->array, active first, fields preserved', () => {
    const m = new Map([
      ['a', { type: 'bash', status: 'completed', command: 'done' }],
      ['b', { type: 'bash', status: 'running', command: 'go' }],
    ]);
    const list = buildTaskList(m);
    expect(list.map((t) => t.id)).toEqual(['b', 'a']);
    expect(list[0]).toMatchObject({ id: 'b', status: 'running', command: 'go' });
  });

  it('activeCount: counts active over an array and an iterator', () => {
    const arr = [{ status: 'running' }, { status: 'completed' }, { status: 'paused' }];
    expect(activeCount(arr)).toBe(2);
    expect(activeCount(new Map([['x', { status: 'pending' }]]).values())).toBe(1);
  });
});
