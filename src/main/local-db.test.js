import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it } from 'vitest';
import {
  acknowledgeRemoteEvents,
  appendRemoteEvent,
  deleteCache,
  getCache,
  initLocalDb,
  remoteEventAck,
  remoteEventHead,
  remoteEventsAfter,
  reviewCacheKey,
  setCache,
} from './local-db.js';

let dir = null;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = null;
});

describe('local-db cache', () => {
  it('keeps nested selection fields in cache keys', () => {
    expect(reviewCacheKey('/repo', { iid: 7 })).not.toBe(reviewCacheKey('/repo', { iid: 8 }));
    expect(reviewCacheKey('/repo', { iid: 7, host: 'gitlab' })).toBe(reviewCacheKey('/repo', { host: 'gitlab', iid: 7 }));
  });

  it('roundtrips JSON payloads by namespace and key', () => {
    dir = mkdtempSync(join(tmpdir(), 'deck-db-'));
    initLocalDb(dir);
    const key = reviewCacheKey('/repo', { iid: 7 });

    setCache('review:v1', key, { status: 'ok', threads: [{ id: 't1' }] }, 123);

    expect(getCache('review:v1', key)).toEqual({
      updatedAt: 123,
      payload: { status: 'ok', threads: [{ id: 't1' }] },
    });
    deleteCache('review:v1', key);
    expect(getCache('review:v1', key)).toBeNull();
  });

  it('stores arbitrary JSON through a UTF-8 buffer and rejects invalid keys before sqlite', () => {
    dir = mkdtempSync(join(tmpdir(), 'deck-db-unicode-'));
    initLocalDb(dir);
    const payload = { text: '🙂'.repeat(2_000), missing: undefined };

    setCache('review:v1', 'unicode', payload, 456);

    expect(getCache('review:v1', 'unicode')).toEqual({
      updatedAt: 456,
      payload: { text: '🙂'.repeat(2_000) },
    });
    expect(() => setCache('', 'key', payload)).toThrow('namespace must be a non-empty string');
    expect(() => setCache('review:v1', null, payload)).toThrow('key must be a non-empty string');
  });
});

describe('remote event journal', () => {
  it('assigns ordered project sequences and resumes after an acknowledged cursor', () => {
    dir = mkdtempSync(join(tmpdir(), 'deck-events-'));
    initLocalDb(dir);

    const first = appendRemoteEvent('project-1', 'session:event', { text: 'one' }, 100);
    const second = appendRemoteEvent('project-1', 'project:state', { busy: true }, 101);
    appendRemoteEvent('project-2', 'session:event', { text: 'other' }, 102);

    expect(first).toMatchObject({ sequence: 1, eventId: 'project-1:1' });
    expect(second).toMatchObject({ sequence: 2, eventId: 'project-1:2' });
    expect(remoteEventHead('project-1')).toBe(2);
    expect(remoteEventsAfter('project-1', 1)).toMatchObject({
      headSequence: 2,
      resetRequired: false,
      hasMore: false,
      events: [{ sequence: 2, event: 'project:state', data: { busy: true } }],
    });

    acknowledgeRemoteEvents('phone-1', 'project-1', 2, 200);
    acknowledgeRemoteEvents('phone-1', 'project-1', 1, 201);
    expect(remoteEventAck('phone-1', 'project-1')).toBe(2);
  });

  it('requests a snapshot when a client cursor is ahead of the retained journal', () => {
    dir = mkdtempSync(join(tmpdir(), 'deck-events-reset-'));
    initLocalDb(dir);
    appendRemoteEvent('project-1', 'session:event', { text: 'one' });

    expect(remoteEventsAfter('project-1', 10)).toMatchObject({
      events: [],
      headSequence: 1,
      resetRequired: true,
    });
  });

  it('roundtrips large unicode event payloads without binding arbitrary strings', () => {
    dir = mkdtempSync(join(tmpdir(), 'deck-events-unicode-'));
    initLocalDb(dir);
    const text = 'Helmdeck 🙂 данные '.repeat(10_000);

    appendRemoteEvent('project-1', 'session:event', { text }, 300);

    expect(remoteEventsAfter('project-1', 0).events[0]).toMatchObject({
      event: 'session:event',
      data: { text },
      createdAt: 300,
    });
    expect(() => appendRemoteEvent(undefined, 'session:event', null)).toThrow(
      'projectId must be a non-empty string',
    );
    expect(() => acknowledgeRemoteEvents({}, 'project-1', 1)).toThrow(
      'deviceId must be a non-empty string',
    );
  });
});
