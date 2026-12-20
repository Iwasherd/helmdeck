import { describe, expect, it } from 'vitest';
import {
  classifiableBubbles, collectTurnRefs, filterRecordsForTopic, topicSendPrefix, withTopicPrefix,
} from './topic-helpers.js';
import { recordHash } from '../../lib/record-hash.js';

let seq = 0;
const bubble = (cls, text, extra = {}) => ({ id: ++seq, kind: 'bubble', cls, text, ts: seq * 10, ...extra });
const tool = () => ({ id: ++seq, kind: 'tool', name: 'Read' });

describe('filterRecordsForTopic', () => {
  it('keeps only referenced bubbles, in ledger order', () => {
    const a = bubble('user', 'alpha');
    const b = bubble('assistant', 'beta');
    const c = bubble('user', 'gamma');
    const records = [a, tool(), b, bubble('info', 'note'), c];
    const set = new Set([recordHash('user', 'gamma'), recordHash('user', 'alpha')]);
    expect(filterRecordsForTopic(records, set)).toEqual([a, c]);
  });

  it('does not match a bubble of another class with the same text', () => {
    const a = bubble('assistant', 'same');
    expect(filterRecordsForTopic([a], new Set([recordHash('user', 'same')]))).toEqual([]);
  });

  it('keeps pending permission and question cards but not resolved ones', () => {
    const pendingPerm = { id: ++seq, kind: 'perm', resolved: null };
    const donePerm = { id: ++seq, kind: 'perm', resolved: 'Allowed' };
    const pendingQuestion = { id: ++seq, kind: 'question', resolved: null };
    const doneQuestion = { id: ++seq, kind: 'question', resolved: 'Answered' };
    const out = filterRecordsForTopic([pendingPerm, donePerm, pendingQuestion, doneQuestion], new Set());
    expect(out).toEqual([pendingPerm, pendingQuestion]);
  });

  it('returns nothing for an empty topic', () => {
    expect(filterRecordsForTopic([bubble('user', 'x'), tool()], new Set())).toEqual([]);
  });

  it('shows the live answer of the bound turn before refs exist', () => {
    const before = bubble('assistant', 'older');
    const user = bubble('user', 'bound question');
    const streaming = bubble('assistant', 'partial', { streaming: true });
    const set = new Set([recordHash('user', 'bound question')]);
    expect(filterRecordsForTopic([before, user, tool(), streaming], set, { fromId: user.id })).toEqual([user, streaming]);
  });

  it('ends the bound span at the next unrelated user bubble', () => {
    const user = bubble('user', 'bound');
    const answer = bubble('assistant', 'answer');
    const other = bubble('user', 'other topic');
    const otherAnswer = bubble('assistant', 'other answer');
    const set = new Set([recordHash('user', 'bound')]);
    expect(filterRecordsForTopic([user, answer, other, otherAnswer], set, { fromId: user.id })).toEqual([user, answer]);
  });
});

describe('collectTurnRefs', () => {
  it('collects settled assistant bubbles of the turn', () => {
    const user = bubble('user', 'q');
    const a1 = bubble('assistant', 'first');
    const streaming = bubble('assistant', 'live', { streaming: true });
    const empty = bubble('assistant', '  ');
    const a2 = bubble('assistant', 'second');
    const next = bubble('user', 'next');
    const after = bubble('assistant', 'after');
    const refs = collectTurnRefs([user, a1, streaming, empty, a2, next, after], user.id, new Set([recordHash('user', 'q')]));
    expect(refs).toEqual([
      { ts: a1.ts, h: recordHash('assistant', 'first'), cls: 'assistant' },
      { ts: a2.ts, h: recordHash('assistant', 'second'), cls: 'assistant' },
    ]);
  });

  it('returns nothing when the start record is gone', () => {
    expect(collectTurnRefs([bubble('assistant', 'x')], 999999, new Set())).toEqual([]);
  });
});

describe('classifiableBubbles', () => {
  it('returns the last N settled chat bubbles oldest first with trimmed text', () => {
    const records = [
      bubble('user', 'one'), bubble('info', 'info'), bubble('assistant', 'two'), tool(),
      bubble('assistant', 'streaming', { streaming: true }), bubble('user', '   '), bubble('user', 'x'.repeat(4000)),
    ];
    const items = classifiableBubbles(records, 3);
    expect(items.map((i) => i.cls)).toEqual(['user', 'assistant', 'user']);
    expect(items[0].text).toBe('one');
    expect(items[2].text).toHaveLength(1500);
    expect(items[0]).toMatchObject({ h: recordHash('user', 'one'), ts: records[0].ts });
  });
});

describe('topicSendPrefix', () => {
  it('formats ticket and incident topics', () => {
    expect(topicSendPrefix({ kind: 'ticket', key: 'PAY-1511', title: 'Refund bug' })).toBe('[Deck topic tab: PAY-1511 — Refund bug]\n\n');
    expect(topicSendPrefix({ kind: 'incident', key: '', title: 'ZignSec key' })).toBe('[Deck topic tab: ZignSec key]\n\n');
  });

  it('adds the context prompt for custom topics', () => {
    expect(topicSendPrefix({ kind: 'custom', key: '', title: 'Deploys', prompt: ' everything about deploys ' }))
      .toBe('[Deck topic tab: Deploys]\nTopic context: everything about deploys\n\n');
  });

  it('is empty without a topic', () => {
    expect(topicSendPrefix(null)).toBe('');
  });
});

describe('withTopicPrefix', () => {
  it('prepends to plain text', () => {
    expect(withTopicPrefix('hi', '[T]\n\n')).toBe('[T]\n\nhi');
  });

  it('inserts a text block and keeps attachments', () => {
    const blocks = [{ type: 'text', text: 'hi' }, { type: 'image', source: {} }];
    const out = withTopicPrefix(blocks, '[T]\n\n');
    expect(out[0]).toEqual({ type: 'text', text: '[T]' });
    expect(out.slice(1)).toEqual(blocks);
    expect(blocks).toHaveLength(2);
  });

  it('inserts after a seed block when asked', () => {
    const out = withTopicPrefix([{ type: 'text', text: 'seed' }, { type: 'text', text: 'hi' }], '[T]\n\n', 1);
    expect(out.map((b) => b.text)).toEqual(['seed', '[T]', 'hi']);
  });

  it('does nothing without a prefix', () => {
    expect(withTopicPrefix('hi', '')).toBe('hi');
  });
});

describe('stripTopicPrefix', () => {
  it('removes the topic header written by topicSendPrefix and keeps other text', async () => {
    const { stripTopicPrefix, topicSendPrefix } = await import('./topic-helpers.js');
    const ticket = { key: 'PAY-1511', title: 'ZignSec key', kind: 'ticket' };
    const custom = { key: '', title: 'Infra', kind: 'custom', prompt: 'Kubernetes and deploys.' };
    expect(stripTopicPrefix(`${topicSendPrefix(ticket)}check the logs`)).toBe('check the logs');
    expect(stripTopicPrefix(`${topicSendPrefix(custom)}restart it`)).toBe('restart it');
    expect(stripTopicPrefix(topicSendPrefix(ticket).trimEnd())).toBe('');
    expect(stripTopicPrefix('[Deck note] keep me')).toBe('[Deck note] keep me');
    expect(stripTopicPrefix('plain')).toBe('plain');
  });
});

