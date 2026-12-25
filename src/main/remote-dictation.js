import { randomUUID } from 'node:crypto';
import { DictationManager } from './dictation.js';

// Streaming dictation for Helmdeck Mobile. The phone pushes raw 16 kHz mono s16le PCM in small
// chunks; every push answers with the recognition events produced since the previous call,
// so the phone needs no separate event channel. Stop flushes the last segment and waits for
// the pending recognitions.

const MAX_CHUNK_BYTES = 512 * 1024;
const MAX_STREAMS_PER_DEVICE = 2;

export class RemoteDictationStreams {
  constructor({ ensureReady, transcribe, getRefiner, useWhisper, getLive, idleMs = 2 * 60_000, stopWaitMs = 20_000, now = Date.now } = {}) {
    this.ensureReady = ensureReady;
    this.transcribe = transcribe;
    this.getRefiner = getRefiner;
    this.useWhisper = useWhisper;
    this.getLive = getLive;
    this.idleMs = idleMs;
    this.stopWaitMs = stopWaitMs;
    this.now = now;
    this.streams = new Map();
  }

  start({ lang = 'ru' } = {}, deviceId = '') {
    this.dropExpired();
    const own = [...this.streams.values()].filter((s) => s.deviceId === deviceId);
    while (own.length >= MAX_STREAMS_PER_DEVICE) this.close(own.shift());

    const stream = {
      id: randomUUID(),
      deviceId,
      status: 'starting',
      events: [],
      pending: 0,
      idleWaiters: [],
      lastSeen: this.now(),
      manager: null,
    };
    stream.ready = Promise.resolve()
      .then(() => this.ensureReady())
      .then(() => {
        stream.status = 'ready';
      }, (error) => {
        stream.status = 'error';
        stream.events.push({ type: 'error', message: String(error?.message || error) });
      });
    stream.manager = new DictationManager({
      emit: (channel, payload) => this.onEmit(stream, channel, payload),
      transcribe: async (wav, language) => {
        await stream.ready;
        // The start error is already reported once; do not repeat it for every segment.
        if (stream.status === 'error') return '';
        return this.transcribe(wav, language);
      },
      getRefiner: this.getRefiner,
      useWhisper: this.useWhisper,
      getLive: this.getLive,
    });
    stream.manager.start(String(lang ?? ''), { capture: 'external' });
    this.streams.set(stream.id, stream);
    return { streamId: stream.id, status: stream.status };
  }

  push({ streamId, pcm = '' } = {}, deviceId = '') {
    const stream = this.get(streamId, deviceId);
    const audio = Buffer.from(String(pcm || ''), 'base64');
    if (audio.length > MAX_CHUNK_BYTES) throw new Error('Audio chunk is too large');
    // Keep whole 16-bit samples only.
    stream.manager.pushPcm16(audio.subarray(0, audio.length - (audio.length % 2)));
    return this.drain(stream);
  }

  async stop({ streamId } = {}, deviceId = '') {
    const stream = this.get(streamId, deviceId);
    stream.manager.stop();
    await this.waitIdle(stream);
    this.streams.delete(stream.id);
    return { ...this.drain(stream), done: true };
  }

  get(streamId, deviceId) {
    const stream = this.streams.get(String(streamId || ''));
    if (!stream || stream.deviceId !== deviceId) throw new Error('Dictation stream not found');
    stream.lastSeen = this.now();
    return stream;
  }

  drain(stream) {
    return { status: stream.status, pending: stream.pending, events: stream.events.splice(0) };
  }

  onEmit(stream, channel, payload = {}) {
    if (channel === 'dict:interim') stream.events.push({ type: 'interim', id: payload.id, text: payload.text || '' });
    else if (channel === 'dict:final') stream.events.push({ type: 'final', id: payload.id, text: payload.text || '' });
    else if (channel === 'dict:error') stream.events.push({ type: 'error', message: payload.message || 'Recognition failed' });
    else if (channel === 'dict:pending') {
      stream.pending = Math.max(0, stream.pending + (Number(payload.delta) || 0));
      if (stream.pending === 0) stream.idleWaiters.splice(0).forEach((resolve) => resolve());
    }
  }

  waitIdle(stream) {
    if (stream.pending === 0) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, this.stopWaitMs);
      timer.unref?.();
      stream.idleWaiters.push(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  }

  close(stream) {
    stream.manager.stop();
    this.streams.delete(stream.id);
  }

  dropExpired() {
    const cutoff = this.now() - this.idleMs;
    for (const stream of [...this.streams.values()]) {
      if (stream.lastSeen < cutoff) this.close(stream);
    }
  }
}
