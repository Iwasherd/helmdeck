import { describe, expect, it, vi } from 'vitest';
import { RemoteDictationStreams } from './remote-dictation.js';

const RATE = 16000;

function pcm(ms, amplitude) {
  const samples = (RATE * ms) / 1000;
  const buf = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i++) {
    const value = Math.round(Math.sin(i / 8) * amplitude * 32767);
    buf.writeInt16LE(value, i * 2);
  }
  return buf.toString('base64');
}

const speech = (ms) => pcm(ms, 0.3);
const silence = (ms) => pcm(ms, 0);

describe('RemoteDictationStreams', () => {
  it('returns final text for a spoken segment and waits for it on stop', async () => {
    const transcribe = vi.fn(async () => 'hello world');
    const streams = new RemoteDictationStreams({ ensureReady: async () => {}, transcribe });
    const { streamId } = streams.start({ lang: 'ru' }, 'phone-1');

    streams.push({ streamId, pcm: speech(1000) }, 'phone-1');
    streams.push({ streamId, pcm: silence(800) }, 'phone-1');
    const result = await streams.stop({ streamId }, 'phone-1');

    expect(transcribe).toHaveBeenCalledWith(expect.any(Buffer), 'ru');
    expect(result.done).toBe(true);
    expect(result.status).toBe('ready');
    expect(result.events).toContainEqual({ type: 'final', id: 0, text: 'hello world' });
  });

  it('returns the refined text on stop', async () => {
    const streams = new RemoteDictationStreams({
      ensureReady: async () => {}, transcribe: async () => 'draft', getRefiner: () => async () => 'refined',
    });
    const { streamId } = streams.start({ lang: 'ru' }, 'phone-1');
    streams.push({ streamId, pcm: speech(1000) }, 'phone-1');
    const result = await streams.stop({ streamId }, 'phone-1');
    expect(result.events.at(-1)).toEqual({ type: 'final', id: 0, text: 'refined' });
  });

  it('flushes the unfinished segment when the phone stops mid-sentence', async () => {
    const transcribe = vi.fn(async () => 'tail');
    const streams = new RemoteDictationStreams({ ensureReady: async () => {}, transcribe });
    const { streamId } = streams.start({ lang: '' }, 'phone-1');

    streams.push({ streamId, pcm: speech(900) }, 'phone-1');
    const result = await streams.stop({ streamId }, 'phone-1');

    expect(transcribe).toHaveBeenCalledWith(expect.any(Buffer), '');
    expect(result.events.filter((e) => e.type === 'final')).toEqual([{ type: 'final', id: 0, text: 'tail' }]);
  });

  it('holds recognition until the service is ready', async () => {
    let markReady;
    const ready = new Promise((resolve) => { markReady = resolve; });
    const transcribe = vi.fn(async () => 'later');
    const streams = new RemoteDictationStreams({ ensureReady: () => ready, transcribe });
    const { streamId, status } = streams.start({}, 'phone-1');
    expect(status).toBe('starting');

    streams.push({ streamId, pcm: speech(1000) }, 'phone-1');
    const pushed = streams.push({ streamId, pcm: silence(800) }, 'phone-1');
    expect(pushed.status).toBe('starting');
    expect(transcribe).not.toHaveBeenCalled();

    markReady();
    const result = await streams.stop({ streamId }, 'phone-1');
    expect(result.events).toContainEqual({ type: 'final', id: 0, text: 'later' });
  });

  it('reports a start failure once instead of once per segment', async () => {
    const transcribe = vi.fn();
    const streams = new RemoteDictationStreams({
      ensureReady: async () => { throw new Error('docker is down'); },
      transcribe,
    });
    const { streamId } = streams.start({}, 'phone-1');
    streams.push({ streamId, pcm: speech(1000) }, 'phone-1');
    streams.push({ streamId, pcm: silence(800) }, 'phone-1');
    const result = await streams.stop({ streamId }, 'phone-1');

    expect(transcribe).not.toHaveBeenCalled();
    expect(result.status).toBe('error');
    expect(result.events.filter((e) => e.type === 'error')).toEqual([{ type: 'error', message: 'docker is down' }]);
  });

  it('keeps streams private to the device that opened them', () => {
    const streams = new RemoteDictationStreams({ ensureReady: async () => {}, transcribe: async () => '' });
    const { streamId } = streams.start({}, 'phone-1');
    expect(() => streams.push({ streamId, pcm: silence(100) }, 'phone-2')).toThrow('Dictation stream not found');
  });

  it('drops streams the phone abandoned', () => {
    let now = 0;
    const streams = new RemoteDictationStreams({
      ensureReady: async () => {}, transcribe: async () => '', idleMs: 1000, now: () => now,
    });
    const { streamId } = streams.start({}, 'phone-1');
    now = 5000;
    streams.start({}, 'phone-2');
    expect(() => streams.push({ streamId, pcm: silence(100) }, 'phone-1')).toThrow('Dictation stream not found');
  });
});
