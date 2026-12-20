import { describe, it, expect, beforeEach } from 'vitest';
import { createSession, state, sessionState, activeProject } from './session.js';

beforeEach(() => {
  state.projects = [];
  state.activeId = null;
  state.sessions.clear();
});

describe('createSession', () => {
  it('returns the documented defaults', () => {
    const s = createSession();
    expect(s.running).toBe(false);
    expect(s.busy).toBe(false);
    expect(s.streamId).toBe(null);
    expect(s.records).toEqual([]);
    expect(s.historyLoaded).toBe(false);
    expect(s.pending).toBe(0);
    expect(s.ctxTokens).toBe(0);
    expect(s.ctxWindow).toBe(200000);
    expect(s.activity).toBe('think');
    expect(s.sideTab).toBe('files');
    expect(s.model).toBe('');
  });

  it('uses plain (non-reactive) collections', () => {
    const s = createSession();
    expect(s.tasks).toBeInstanceOf(Map);
    expect(s.ctxFiles).toBeInstanceOf(Set);
    expect(s.injectedPins).toBeInstanceOf(Set);
    expect(s.injectedKb).toBeInstanceOf(Set);
    expect(s.commitChecked).toBeInstanceOf(Set);
    expect(s.treeExpanded).toBeInstanceOf(Set);
  });

  it('returns independent instances (collections are not shared)', () => {
    const a = createSession();
    const b = createSession();
    a.tasks.set('t1', {});
    a.records.push({ id: 1 });
    expect(b.tasks.size).toBe(0);
    expect(b.records).toEqual([]);
  });
});

describe('sessionState', () => {
  it('creates a session lazily and memoizes it', () => {
    const first = sessionState('p1');
    const second = sessionState('p1');
    expect(first).toBe(second);
    expect(state.sessions.size).toBe(1);
  });

  it('keeps a distinct session per project id', () => {
    const a = sessionState('p1');
    const b = sessionState('p2');
    expect(a).not.toBe(b);
    expect(state.sessions.size).toBe(2);
  });
});

describe('activeProject', () => {
  it('returns the project matching activeId', () => {
    state.projects = [{ id: 'p1', name: 'A' }, { id: 'p2', name: 'B' }];
    state.activeId = 'p2';
    expect(activeProject()).toBe(state.projects[1]);
  });

  it('returns undefined when nothing is active', () => {
    state.projects = [{ id: 'p1' }];
    state.activeId = null;
    expect(activeProject()).toBeUndefined();
  });
});
