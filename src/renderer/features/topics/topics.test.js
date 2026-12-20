import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mocks = vi.hoisted(() => ({
  deck: {
    listTopics: vi.fn(), classifyTopics: vi.fn(), addTopicRefs: vi.fn(), onSessionEvent: vi.fn(),
  },
  records: [],
}));
vi.mock('../../shared/ipc/deck.js', () => ({ default: mocks.deck }));
vi.mock('../chat/ledger.js', () => ({ liveRecords: () => mocks.records }));

import { topicsStore, switchTopicsProject, refSet } from './topics.svelte.js';
import { topicForSend, bindTurnToTopic } from './topics.js';
import { recordHash } from '../../lib/record-hash.js';

const [onEvent] = mocks.deck.onSessionEvent.mock.calls[0];
const topic = (id, over = {}) => ({ id, key: '', title: id, kind: 'incident', prompt: '', refs: [], ...over });
const bubble = (id, cls, text, extra = {}) => ({ id, kind: 'bubble', cls, text, ts: id * 10, ...extra });

beforeEach(() => {
  vi.useFakeTimers();
  mocks.deck.listTopics.mockReset().mockResolvedValue({ topics: [] });
  mocks.deck.classifyTopics.mockReset().mockResolvedValue({ topics: [] });
  mocks.deck.addTopicRefs.mockReset().mockResolvedValue({ topics: [] });
  mocks.records = [];
  Object.assign(topicsStore, { projectId: 'p1', topics: [], active: 'all', busy: false, error: '', turns: {} });
});
afterEach(() => vi.useRealTimers());

describe('topics store', () => {
  it('switching projects resets to All and reloads the topics', async () => {
    mocks.deck.listTopics.mockResolvedValue({ topics: [topic('a')] });
    topicsStore.active = 'a';
    switchTopicsProject('p2');
    expect(topicsStore.active).toBe('all');
    expect(topicsStore.projectId).toBe('p2');
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.deck.listTopics).toHaveBeenCalledWith('p2');
    expect(topicsStore.topics.map((t) => t.id)).toEqual(['a']);
  });

  it('refSet collects reference hashes', () => {
    expect([...refSet({ refs: [{ h: '00000001' }, { h: '00000002' }] })]).toEqual(['00000001', '00000002']);
    expect(refSet(null).size).toBe(0);
  });

  it('topicForSend is null on All and a snapshot on a topic tab', () => {
    topicsStore.topics = [topic('a', { key: 'PAY-1', title: 'Pay', kind: 'ticket' })];
    expect(topicForSend('p1')).toBeNull();
    topicsStore.active = 'a';
    expect(topicForSend('p1')).toEqual({ id: 'a', key: 'PAY-1', title: 'Pay', kind: 'ticket', prompt: '' });
    expect(topicForSend('other')).toBeNull();
  });
});

describe('turn binding and auto classification', () => {
  it('files the user bubble at once and the assistant bubbles at the turn end', async () => {
    topicsStore.topics = [topic('a')];
    const user = bubble(1, 'user', 'bound question');
    bindTurnToTopic('p1', 'a', user);
    expect(mocks.deck.addTopicRefs).toHaveBeenCalledWith('p1', 'a', [{ ts: 10, h: recordHash('user', 'bound question'), cls: 'user' }]);
    expect(topicsStore.turns.p1).toEqual({ topicId: 'a', startId: 1 });

    mocks.records = [user, bubble(2, 'assistant', 'the answer'), bubble(3, 'assistant', 'still going', { streaming: true })];
    mocks.deck.addTopicRefs.mockClear();
    onEvent('p1', { type: 'result' });
    await vi.advanceTimersByTimeAsync(400);
    expect(mocks.deck.addTopicRefs).toHaveBeenCalledWith('p1', 'a', [{ ts: 20, h: recordHash('assistant', 'the answer'), cls: 'assistant' }]);
    expect(topicsStore.turns.p1).toBeUndefined();
    // the classifier runs after the bound refs and still sees the settled bubbles
    expect(mocks.deck.classifyTopics).toHaveBeenCalledTimes(1);
    const items = mocks.deck.classifyTopics.mock.calls[0][1];
    expect(items.map((i) => i.cls)).toEqual(['user', 'assistant']);
  });

  it('classifies the latest bubbles after a result without a bound turn', async () => {
    mocks.records = Array.from({ length: 40 }, (_, i) => bubble(i + 1, i % 2 ? 'assistant' : 'user', `message ${i}`));
    onEvent('p1', { type: 'result' });
    expect(mocks.deck.classifyTopics).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(400);
    expect(mocks.deck.classifyTopics).toHaveBeenCalledTimes(1);
    expect(mocks.deck.classifyTopics.mock.calls[0][1]).toHaveLength(30);
    expect(mocks.deck.addTopicRefs).not.toHaveBeenCalled();
  });

  it('ignores other session events', async () => {
    mocks.records = [bubble(1, 'user', 'x')];
    onEvent('p1', { type: 'assistant' });
    await vi.advanceTimersByTimeAsync(400);
    expect(mocks.deck.classifyTopics).not.toHaveBeenCalled();
  });

  it('keeps the original turn start when a steer from the same tab arrives', () => {
    bindTurnToTopic('p1', 'a', bubble(1, 'user', 'first'));
    bindTurnToTopic('p1', 'a', bubble(5, 'user', 'steer'));
    expect(topicsStore.turns.p1.startId).toBe(1);
    bindTurnToTopic('p1', 'b', bubble(9, 'user', 'other'));
    expect(topicsStore.turns.p1).toEqual({ topicId: 'b', startId: 9 });
  });

  it('surfaces a classifier IPC failure without throwing', async () => {
    mocks.records = [bubble(1, 'user', 'x')];
    mocks.deck.classifyTopics.mockRejectedValue(new Error('boom'));
    onEvent('p1', { type: 'result' });
    await vi.advanceTimersByTimeAsync(400);
    expect(topicsStore.error).toBe('boom');
  });
});
