import { describe, it, expect } from 'vitest';
import {
  nextId, rec, normalizeRecordIds, computeWinStart, olderStart, renderedCount, findTool,
  MAX_RENDERED, LOAD_BATCH,
} from './chat-log.js';

describe('chat-log model', () => {
  it('nextId is monotonic and unique', () => {
    const a = nextId();
    const b = nextId();
    expect(b).toBeGreaterThan(a);
  });

  it('rec assigns id + kind and spreads props', () => {
    const r = rec('bubble', { cls: 'assistant', text: 'hi' });
    expect(r.kind).toBe('bubble');
    expect(r.cls).toBe('assistant');
    expect(r.text).toBe('hi');
    expect(typeof r.id).toBe('number');
  });

  it('stamps bubbles with a creation timestamp unless one is given', () => {
    const before = Date.now();
    const stamped = rec('bubble', { cls: 'user', text: 'x' });
    expect(stamped.ts).toBeGreaterThanOrEqual(before);
    expect(rec('bubble', { cls: 'user', text: 'x', ts: 42 }).ts).toBe(42);
    expect('ts' in rec('tool', { toolId: 't' })).toBe(false);
  });

  it('continues ids after restored history and repairs duplicates', () => {
    const records = normalizeRecordIds([
      { id: 5000, kind: 'bubble', text: 'old' },
      { id: 5000, kind: 'bubble', text: 'duplicate' },
      { kind: 'bubble', text: 'missing' },
    ]);
    expect(new Set(records.map((r) => r.id)).size).toBe(3);
    expect(records[0].id).toBe(5000);
    expect(records[1].id).toBeGreaterThan(5000);
    expect(records[2].id).toBeGreaterThan(records[1].id);
    expect(nextId()).toBeGreaterThan(records[2].id);
  });

  it('computeWinStart keeps last MAX_RENDERED', () => {
    expect(computeWinStart(10)).toBe(0);
    expect(computeWinStart(MAX_RENDERED + 30)).toBe(30);
    expect(computeWinStart(0)).toBe(0);
  });

  it('olderStart steps back by LOAD_BATCH, clamped at 0', () => {
    expect(olderStart(120)).toBe(120 - LOAD_BATCH);
    expect(olderStart(10)).toBe(0);
    expect(olderStart(0)).toBe(0);
  });

  it('renderedCount = len - winStart, never negative', () => {
    expect(renderedCount(100, 30)).toBe(70);
    expect(renderedCount(10, 50)).toBe(0);
  });

  it('findTool matches by toolId only among tool records', () => {
    const records = [
      rec('bubble', { cls: 'user', text: 'x' }),
      rec('tool', { toolId: 'abc', name: 'Read', status: 'pending' }),
      rec('tool', { toolId: 'def', name: 'Bash', status: 'pending' }),
    ];
    expect(findTool(records, 'def').name).toBe('Bash');
    expect(findTool(records, 'zzz')).toBe(null);
  });
});
