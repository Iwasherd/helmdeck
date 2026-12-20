import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createTopicStore, MAX_CLASSIFIED, MAX_REFS, slugify } from './topic-store.js';

let dir;
let store;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'deck-topics-'));
  store = createTopicStore(dir);
});
afterEach(() => rm(dir, { recursive: true, force: true }));

const hash = (n) => n.toString(16).padStart(8, '0');

describe('topic store', () => {
  it('creates a topic file with a slug id and random suffix', async () => {
    const topic = await store.createTopic('p1', { key: 'PAY-1511', title: 'Refund bug', kind: 'ticket' });
    expect(topic.id).toMatch(/^pay-1511-[0-9a-f]{6}$/);
    expect(topic).toMatchObject({ key: 'PAY-1511', title: 'Refund bug', kind: 'ticket', prompt: '', refs: [] });
    const files = await readdir(join(dir, 'p1'));
    expect(files).toEqual([`${topic.id}.json`]);
    const onDisk = JSON.parse(await readFile(join(dir, 'p1', files[0]), 'utf8'));
    expect(onDisk.id).toBe(topic.id);
  });

  it('dedupes by key case-insensitively', async () => {
    const a = await store.createTopic('p1', { key: 'PAY-1', title: 'One', kind: 'ticket' });
    const b = await store.createTopic('p1', { key: ' pay-1 ', title: 'Other title', kind: 'ticket' });
    expect(b.id).toBe(a.id);
    expect(await store.listTopics('p1')).toHaveLength(1);
  });

  it('dedupes by title when no key is given', async () => {
    const a = await store.createTopic('p1', { title: 'ZignSec key', kind: 'incident' });
    const b = await store.createTopic('p1', { title: 'zignsec KEY', kind: 'incident' });
    expect(b.id).toBe(a.id);
    const c = await store.createTopic('p1', { key: 'AIR-1', title: 'ZignSec key', kind: 'ticket' });
    expect(c.id).not.toBe(a.id);
  });

  it('falls back to incident for unknown kinds and rejects empty titles', async () => {
    const topic = await store.createTopic('p1', { title: 'Something', kind: 'weird' });
    expect(topic.kind).toBe('incident');
    await expect(store.createTopic('p1', { title: '  ' })).rejects.toThrow(/title/);
  });

  it('lists topics by updatedAt descending', async () => {
    const a = await store.createTopic('p1', { title: 'First', kind: 'incident' });
    const b = await store.createTopic('p1', { title: 'Second', kind: 'incident' });
    await new Promise((r) => setTimeout(r, 5));
    await store.addRefs('p1', a.id, [{ ts: 1, h: hash(1), cls: 'user' }]);
    const list = await store.listTopics('p1');
    expect(list.map((t) => t.id)).toEqual([a.id, b.id]);
  });

  it('returns an empty list for unknown projects', async () => {
    expect(await store.listTopics('missing')).toEqual([]);
  });

  it('updates title and prompt and deletes topics', async () => {
    const topic = await store.createTopic('p1', { title: 'Mine', kind: 'custom', prompt: 'a' });
    const updated = await store.updateTopic('p1', topic.id, { title: 'Renamed', prompt: 'b' });
    expect(updated).toMatchObject({ title: 'Renamed', prompt: 'b' });
    expect(await store.updateTopic('p1', 'nope-123456', { title: 'x' })).toBeNull();
    await store.deleteTopic('p1', topic.id);
    expect(await store.listTopics('p1')).toEqual([]);
  });

  it('dedupes refs by hash and timestamp, and by hash when one side has no timestamp', async () => {
    const topic = await store.createTopic('p1', { title: 'T', kind: 'incident' });
    await store.addRefs('p1', topic.id, [
      { ts: 10, h: hash(1), cls: 'user' },
      { ts: 10, h: hash(1), cls: 'user' },
      { ts: 20, h: hash(1), cls: 'user' },
      { ts: 0, h: hash(2), cls: 'assistant' },
    ]);
    let current = (await store.listTopics('p1'))[0];
    expect(current.refs).toHaveLength(3);
    await store.addRefs('p1', topic.id, [{ ts: 30, h: hash(2), cls: 'assistant' }]);
    current = (await store.listTopics('p1'))[0];
    expect(current.refs).toHaveLength(3);
    expect(current.refs.find((r) => r.h === hash(2)).ts).toBe(30);
  });

  it('ignores malformed refs', async () => {
    const topic = await store.createTopic('p1', { title: 'T', kind: 'incident' });
    const result = await store.addRefs('p1', topic.id, [null, { h: 'zz' }, { ts: 5, h: hash(3), cls: 'user' }]);
    expect(result.refs).toEqual([{ ts: 5, h: hash(3), cls: 'user' }]);
  });

  it('caps refs and keeps the newest', async () => {
    const topic = await store.createTopic('p1', { title: 'T', kind: 'incident' });
    const refs = Array.from({ length: MAX_REFS + 10 }, (_, i) => ({ ts: i + 1, h: hash(i), cls: 'user' }));
    await store.addRefs('p1', topic.id, refs);
    const current = (await store.listTopics('p1'))[0];
    expect(current.refs).toHaveLength(MAX_REFS);
    expect(current.refs[current.refs.length - 1].ts).toBe(MAX_REFS + 10);
  });

  it('tracks classified hashes with a cap that keeps the newest', async () => {
    await store.markClassified('p1', [hash(1), hash(2), 'bad']);
    await store.markClassified('p1', [hash(2), hash(3)]);
    expect([...(await store.classifiedSet('p1'))]).toEqual([hash(1), hash(2), hash(3)]);
    const many = Array.from({ length: MAX_CLASSIFIED + 5 }, (_, i) => hash(i + 100));
    await store.markClassified('p2', many);
    const set = await store.classifiedSet('p2');
    expect(set.size).toBe(MAX_CLASSIFIED);
    expect(set.has(hash(100))).toBe(false);
    expect(set.has(hash(MAX_CLASSIFIED + 104))).toBe(true);
  });

  it('keeps _classified.json out of the topic list', async () => {
    await store.markClassified('p1', [hash(1)]);
    expect(await store.listTopics('p1')).toEqual([]);
  });

  it('serializes concurrent writes without losing refs', async () => {
    const topic = await store.createTopic('p1', { title: 'T', kind: 'incident' });
    await Promise.all(Array.from({ length: 10 }, (_, i) => store.addRefs('p1', topic.id, [{ ts: i + 1, h: hash(i), cls: 'user' }])));
    expect((await store.listTopics('p1'))[0].refs).toHaveLength(10);
  });

  it('rejects path traversal in project and topic ids', async () => {
    await expect(store.listTopics('../x')).rejects.toThrow(/project id/);
    await expect(store.createTopic('a/b', { title: 'x' })).rejects.toThrow(/project id/);
    await expect(store.deleteTopic('p1', '../../etc')).rejects.toThrow(/topic id/);
    await expect(store.addRefs('p1', 'A/B', [])).rejects.toThrow(/topic id/);
    await expect(store.markClassified('', [])).rejects.toThrow(/project id/);
  });

  it('slugifies keys and titles', () => {
    expect(slugify('PAY-1511')).toBe('pay-1511');
    expect(slugify('ZignSec key!')).toBe('zignsec-key');
    expect(slugify('')).toBe('topic');
    expect(slugify('Привет')).toBe('topic');
  });
});
