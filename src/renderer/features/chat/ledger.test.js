import { afterEach, describe, expect, it, vi } from 'vitest';
import { state, sessionState } from '../../entities/session/session.js';
import { persistChatRecords } from './ledger.js';

afterEach(() => {
  state.activeId = null;
  state.sessions.clear();
  vi.unstubAllGlobals();
});

describe('chat history persistence', () => {
  it('does not traverse discarded payloads in a long-running session', async () => {
    const updateProject = vi.fn(async () => {});
    vi.stubGlobal('deck', { updateProject });
    const discarded = Array.from({ length: 4200 }, (_, id) => ({
      id, kind: 'bubble', cls: 'assistant',
      get text() { throw new Error('Old history payload must not be traversed'); },
    }));
    const recent = Array.from({ length: 300 }, (_, id) => ({
      id: 4200 + id, kind: 'bubble', cls: 'assistant', text: `message ${id}`,
    }));
    sessionState('long-session').records = [...discarded, ...recent];

    await persistChatRecords('long-session');

    const saved = updateProject.mock.calls[0][1].chatRecords;
    expect(saved).toHaveLength(300);
    expect(saved[0].text).toBe('message 0');
    expect(saved.at(-1).text).toBe('message 299');
  });

  it('counts persistable records rather than pending questions towards the history limit', async () => {
    const updateProject = vi.fn(async () => {});
    vi.stubGlobal('deck', { updateProject });
    sessionState('mixed').records = [
      ...Array.from({ length: 305 }, (_, id) => ({
        id, kind: 'bubble', cls: 'user', text: `${id}`,
      })),
      ...Array.from({ length: 50 }, (_, id) => ({ id: 305 + id, kind: 'question' })),
    ];

    await persistChatRecords('mixed');

    const saved = updateProject.mock.calls[0][1].chatRecords;
    expect(saved).toHaveLength(300);
    expect(saved[0].text).toBe('5');
    expect(saved.at(-1).text).toBe('304');
  });

  it('persists bubble timestamps for topic references', async () => {
    const updateProject = vi.fn(async () => {});
    vi.stubGlobal('deck', { updateProject });
    sessionState('stamped').records = [
      { id: 1, kind: 'bubble', cls: 'user', text: 'hi', ts: 1234 },
      { id: 2, kind: 'bubble', cls: 'assistant', text: 'old record' },
    ];
    await persistChatRecords('stamped');
    const saved = updateProject.mock.calls[0][1].chatRecords;
    expect(saved[0].ts).toBe(1234);
    expect('ts' in saved[1]).toBe(false);
  });
});
