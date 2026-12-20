import { describe, expect, it, vi } from 'vitest';
import { buildTopicPrompt, parseTopicResult, TopicClassifier, TOPIC_SYSTEM_PROMPT } from './topic-classifier.js';

const topics = [
  { id: 'pay-1511-aaaaaa', key: 'PAY-1511', title: 'Refund bug', kind: 'ticket', prompt: '' },
  { id: 'my-tab-bbbbbb', key: '', title: 'My tab', kind: 'custom', prompt: 'Everything about deploys' },
];

describe('buildTopicPrompt', () => {
  it('serializes topics and labeled messages with indexes', () => {
    const prompt = JSON.parse(buildTopicPrompt({
      topics,
      messages: [{ i: 0, role: 'user', text: ' hello ' }, { i: 1, role: 'assistant', text: 'hi' }],
    }));
    expect(prompt.topics[0]).toEqual({ id: 'pay-1511-aaaaaa', key: 'PAY-1511', title: 'Refund bug', kind: 'ticket', prompt: '' });
    expect(prompt.topics[1].prompt).toBe('Everything about deploys');
    expect(prompt.messages).toEqual([{ i: 0, role: 'user', text: 'hello' }, { i: 1, role: 'assistant', text: 'hi' }]);
  });

  it('marks context messages without an index', () => {
    const prompt = JSON.parse(buildTopicPrompt({
      topics: [], messages: [{ role: 'user', text: 'before', context: true }, { i: 0, role: 'assistant', text: 'now' }],
    }));
    expect(prompt.messages[0]).toEqual({ context: true, role: 'user', text: 'before' });
    expect(prompt.messages[1].i).toBe(0);
  });

  it('trims long message text to 1500 chars', () => {
    const prompt = JSON.parse(buildTopicPrompt({ topics: [], messages: [{ i: 0, role: 'user', text: 'x'.repeat(5000) }] }));
    expect(prompt.messages[0].text.length).toBeLessThanOrEqual(1501);
  });
});

describe('parseTopicResult', () => {
  const opts = { topics, count: 3 };

  it('parses plain JSON', () => {
    const text = JSON.stringify({ assign: [{ i: 0, topics: ['pay-1511-aaaaaa'], new: [{ key: 'AIR-12', title: 'Routing', kind: 'ticket' }] }] });
    expect(parseTopicResult(text, opts)).toEqual([
      { i: 0, topics: ['pay-1511-aaaaaa'], new: [{ key: 'AIR-12', title: 'Routing', kind: 'ticket' }] },
    ]);
  });

  it('tolerates code fences and surrounding prose', () => {
    const text = 'Sure! Here you go:\n```json\n{"assign":[{"i":1,"topics":["my-tab-bbbbbb"],"new":[]}]}\n```\nDone.';
    expect(parseTopicResult(text, opts)).toEqual([{ i: 1, topics: ['my-tab-bbbbbb'], new: [] }]);
    expect(parseTopicResult('prefix {"assign":[{"i":2,"topics":["my-tab-bbbbbb"]}]} suffix', opts)).toHaveLength(1);
  });

  it('drops unknown ids, out-of-range indexes and invalid kinds', () => {
    const text = JSON.stringify({ assign: [
      { i: 0, topics: ['ghost'], new: [{ key: '', title: 'Bad kind', kind: 'custom' }] },
      { i: 9, topics: ['pay-1511-aaaaaa'] },
      { i: -1, topics: ['pay-1511-aaaaaa'] },
      { i: 'x', topics: ['pay-1511-aaaaaa'] },
      { i: 1, topics: ['pay-1511-aaaaaa', 'ghost'], new: [{ key: '', title: 'Odd', kind: 'weird' }, { title: '', key: '' , kind: 'incident' }] },
    ] });
    expect(parseTopicResult(text, opts)).toEqual([{ i: 1, topics: ['pay-1511-aaaaaa'], new: [] }]);
  });

  it('caps each message at two topics, existing first', () => {
    const text = JSON.stringify({ assign: [{
      i: 0,
      topics: ['pay-1511-aaaaaa', 'my-tab-bbbbbb'],
      new: [{ key: '', title: 'Extra', kind: 'incident' }],
    }, {
      i: 1, topics: ['pay-1511-aaaaaa'],
      new: [{ key: '', title: 'One', kind: 'incident' }, { key: '', title: 'Two', kind: 'incident' }],
    }] });
    const out = parseTopicResult(text, opts);
    expect(out[0]).toEqual({ i: 0, topics: ['pay-1511-aaaaaa', 'my-tab-bbbbbb'], new: [] });
    expect(out[1].topics).toHaveLength(1);
    expect(out[1].new).toEqual([{ key: '', title: 'One', kind: 'incident' }]);
  });

  it('returns an empty list for garbage', () => {
    expect(parseTopicResult('no json here', opts)).toEqual([]);
    expect(parseTopicResult('{"assign":"nope"}', opts)).toEqual([]);
    expect(parseTopicResult('', opts)).toEqual([]);
    expect(parseTopicResult(null, opts)).toEqual([]);
  });

  it('merges repeated entries for one message', () => {
    const text = JSON.stringify({ assign: [{ i: 0, topics: ['pay-1511-aaaaaa'] }, { i: 0, topics: ['pay-1511-aaaaaa'] }] });
    expect(parseTopicResult(text, opts)).toEqual([{ i: 0, topics: ['pay-1511-aaaaaa'], new: [] }]);
  });
});

function fakeQuery(replyFor) {
  return vi.fn(({ prompt }) => ({
    interrupt: vi.fn(),
    async *[Symbol.asyncIterator]() {
      for await (const input of prompt) {
        const reply = await replyFor(input.message.content);
        if (reply === null) continue; // never answer → timeout path
        yield { type: 'assistant', message: { content: [{ type: 'text', text: reply }] } };
        yield { type: 'result' };
      }
    },
  }));
}

describe('TopicClassifier', () => {
  it('has an English system prompt describing the JSON contract', () => {
    expect(TOPIC_SYSTEM_PROMPT).toContain('{"assign"');
  });

  it('returns parsed assignments from the model reply', async () => {
    const queryFn = fakeQuery(() => '{"assign":[{"i":0,"topics":["pay-1511-aaaaaa"]}]}');
    const classifier = new TopicClassifier({ queryFn });
    const out = await classifier.classify({ topics, messages: [{ role: 'user', text: 'ctx', context: true }, { i: 0, role: 'user', text: 'fix refunds' }] });
    expect(out).toEqual({ assign: [{ i: 0, topics: ['pay-1511-aaaaaa'], new: [] }], failed: false });
    classifier.stop();
  });

  it('serializes requests and reuses one session', async () => {
    const queryFn = fakeQuery(() => '{"assign":[]}');
    const classifier = new TopicClassifier({ queryFn });
    const msgs = [{ i: 0, role: 'user', text: 'a' }];
    await Promise.all([classifier.classify({ topics, messages: msgs }), classifier.classify({ topics, messages: msgs })]);
    expect(queryFn).toHaveBeenCalledTimes(1);
    classifier.stop();
  });

  it('returns an empty failed result on timeout and recovers afterwards', async () => {
    let calls = 0;
    const queryFn = fakeQuery(() => { calls += 1; return calls === 1 ? null : '{"assign":[{"i":0,"topics":["my-tab-bbbbbb"]}]}'; });
    const classifier = new TopicClassifier({ queryFn, timeoutMs: 30 });
    const msgs = [{ i: 0, role: 'user', text: 'a' }];
    expect(await classifier.classify({ topics, messages: msgs })).toEqual({ assign: [], failed: true });
    const second = await classifier.classify({ topics, messages: msgs });
    expect(second.failed).toBe(false);
    expect(second.assign).toHaveLength(1);
    expect(queryFn).toHaveBeenCalledTimes(2);
    classifier.stop();
  });

  it('skips the model when there is nothing to label', async () => {
    const queryFn = fakeQuery(() => '{}');
    const classifier = new TopicClassifier({ queryFn });
    expect(await classifier.classify({ topics, messages: [{ role: 'user', text: 'x', context: true }] })).toEqual({ assign: [], failed: false });
    expect(queryFn).not.toHaveBeenCalled();
  });

  it('recreates the session after the configured number of turns', async () => {
    const queryFn = fakeQuery(() => '{"assign":[]}');
    const classifier = new TopicClassifier({ queryFn, recreateEvery: 2 });
    const msgs = [{ i: 0, role: 'user', text: 'a' }];
    for (let n = 0; n < 3; n += 1) await classifier.classify({ topics, messages: msgs });
    expect(queryFn).toHaveBeenCalledTimes(2);
    classifier.stop();
  });
});
