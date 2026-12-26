import { describe, expect, it, vi } from 'vitest';
import { DictationManager, float32ToPcm16 } from './dictation.js';

describe('float32ToPcm16', () => {
  it('converts normalized samples to signed 16-bit PCM', () => {
    const pcm = float32ToPcm16(new Float32Array([-1, -0.5, 0, 0.5, 1]), 16000);
    expect([...Array(5)].map((_, i) => pcm.readInt16LE(i * 2))).toEqual([-32768, -16384, 0, 16384, 32767]);
  });

  it('downsamples browser audio to 16 kHz', () => {
    const pcm = float32ToPcm16(new Float32Array(4800).fill(0.25), 48000);
    expect(pcm.length).toBe(1600 * 2);
    expect(pcm.readInt16LE(0)).toBe(8192);
  });

  it('accepts a typed-array view received through IPC', () => {
    const values = new Float32Array([0, 0.5, -0.5]);
    const view = new Uint8Array(values.buffer);
    const pcm = float32ToPcm16(view, 16000);
    expect([...Array(3)].map((_, i) => pcm.readInt16LE(i * 2))).toEqual([0, 16384, -16384]);
  });
});

describe('DictationManager voice gating', () => {
  const RATE = 16000;
  const pcm = (ms, amplitude) => {
    const samples = (RATE * ms) / 1000;
    const buf = Buffer.alloc(samples * 2);
    for (let i = 0; i < samples; i++) buf.writeInt16LE(Math.round(Math.sin(i / 8) * amplitude * 32767), i * 2);
    return buf;
  };
  const start = (recognize) => {
    const manager = new DictationManager({ emit: () => {}, recognize });
    manager.start('ru', { capture: 'external' });
    return manager;
  };

  it('ignores a short noise burst instead of sending silence', () => {
    const recognize = vi.fn(async () => 'Thank you');
    const manager = start(recognize);
    manager.pushPcm16(pcm(1000, 0));
    manager.pushPcm16(pcm(200, 0.3));
    manager.pushPcm16(pcm(1000, 0));
    manager.stop();
    expect(recognize).not.toHaveBeenCalled();
  });

  it('cuts long silence around the speech', () => {
    const recognize = vi.fn(async () => 'text');
    const manager = start(recognize);
    manager.pushPcm16(pcm(3000, 0));
    manager.pushPcm16(pcm(1000, 0.3));
    manager.pushPcm16(pcm(800, 0));
    manager.stop();
    const wav = recognize.mock.calls[0][0];
    const audioMs = ((wav.length - 44) / 2 / RATE) * 1000;
    // 1000 ms of speech plus up to 300 ms of padding on each side.
    expect(audioMs).toBeGreaterThanOrEqual(1000);
    expect(audioMs).toBeLessThanOrEqual(1600);
  });
});

describe('DictationManager recording', () => {
  const pcm = (ms, amplitude) => {
    const buf = Buffer.alloc(ms * 32);
    for (let i = 0; i < buf.length / 2; i++) buf.writeInt16LE(Math.round(Math.sin(i / 8) * amplitude * 32767), i * 2);
    return buf;
  };
  const phrase = (manager, ms = 1000) => {
    manager.pushPcm16(pcm(ms, 0.3));
    manager.pushPcm16(pcm(600, 0));
  };
  const setup = (recognize) => {
    const events = [];
    const texts = new Map();
    const manager = new DictationManager({
      emit: (channel, payload) => {
        events.push({ channel, ...payload });
        if (channel === 'dict:final') texts.set(payload.id, payload.text);
      },
      recognize,
    });
    manager.start('ru', { capture: 'external' });
    return { manager, events, text: () => [...texts.values()].join(' ') };
  };

  it('recognizes all phrases in one request before stop resolves', async () => {
    const recognize = vi.fn(async () => ' Exact text. ');
    const { manager, events, text } = setup(recognize);
    phrase(manager);
    phrase(manager);
    await manager.stop();
    expect(recognize).toHaveBeenCalledTimes(1);
    expect(recognize.mock.calls[0][1]).toBe('ru');
    expect(text()).toBe('Exact text.');
    expect(events.filter((e) => e.channel === 'dict:pending').reduce((sum, e) => sum + e.delta, 0)).toBe(0);
  });

  it('recognizes a long recording in blocks while the user still speaks', async () => {
    let block = 0;
    const recognize = vi.fn(async () => `block${++block}`);
    const { manager, text } = setup(recognize);
    for (let i = 0; i < 5; i++) phrase(manager, 5000);
    expect(recognize).toHaveBeenCalledTimes(1);
    await manager.stop();
    expect(recognize).toHaveBeenCalledTimes(2);
    expect(text()).toBe('block1 block2');
  });

  it('reports a failed block and continues with the next one', async () => {
    const recognize = vi.fn().mockRejectedValueOnce(new Error('timed out')).mockResolvedValueOnce('second');
    const { manager, events, text } = setup(recognize);
    for (let i = 0; i < 4; i++) phrase(manager, 5000);
    await vi.waitFor(() => expect(events.some((e) => e.channel === 'dict:error')).toBe(true));
    phrase(manager);
    await manager.stop();
    expect(events.filter((e) => e.channel === 'dict:error').map((e) => e.message)).toEqual([expect.stringContaining('timed out')]);
    expect(text()).toBe('second');
  });

  it('drops late results of a previous recording', async () => {
    let release;
    const { manager, text } = setup(() => new Promise((resolve) => { release = resolve; }));
    phrase(manager);
    const finished = manager.stop();
    manager.start('ru', { capture: 'external' });
    release('old text');
    await finished;
    expect(text()).toBe('');
  });
});

describe('DictationManager live recognition', () => {
  const pcm = (ms, amplitude) => {
    const buf = Buffer.alloc(ms * 32);
    for (let i = 0; i < buf.length / 2; i++) buf.writeInt16LE(Math.round(Math.sin(i / 8) * amplitude * 32767), i * 2);
    return buf;
  };
  const setup = (finish) => {
    const texts = new Map();
    const errors = [];
    const session = { push: vi.fn(), finish, close: vi.fn() };
    let handlers;
    const recognize = vi.fn(async () => 'from the recording');
    const manager = new DictationManager({
      emit: (channel, payload) => {
        if (channel === 'dict:final' || channel === 'dict:interim') texts.set(payload.id, payload.text);
        if (channel === 'dict:error') errors.push(payload.message);
      },
      recognize,
      openLive: (options) => { handlers = options; return session; },
    });
    manager.start('ru', { capture: 'external' });
    const say = (ms = 1000) => { manager.pushPcm16(pcm(ms, 0.3)); manager.pushPcm16(pcm(600, 0)); };
    return { manager, session, recognize, errors, say, handlers, text: () => [...texts.values()].filter(Boolean).join(' ') };
  };

  it('shows words while the user speaks and does not send the recording', async () => {
    const { manager, session, recognize, say, handlers, text } = setup(async () => 'live text.');
    for (let i = 0; i < 5; i++) say(5000);
    handlers.onText('live');
    expect(text()).toBe('live');
    expect(session.push).toHaveBeenCalled();
    await manager.stop();
    expect(text()).toBe('live text.');
    expect(recognize).not.toHaveBeenCalled();
  });

  it('recognizes the whole recording when the live session fails', async () => {
    const { manager, recognize, errors, say, handlers, text } = setup(vi.fn());
    manager.pushPcm16(pcm(200, 0.3)); // a short noise takes the first segment id
    manager.pushPcm16(pcm(600, 0));
    for (let i = 0; i < 4; i++) say(5000);
    handlers.onText('live words');
    handlers.onError(new Error('limit reached'));
    say();
    await manager.stop();
    expect(errors).toEqual([expect.stringContaining('limit reached')]);
    expect(recognize).toHaveBeenCalledTimes(2);
    expect(text()).toBe('from the recording from the recording');
  });

  it('recognizes the recording when the live session ends without text', async () => {
    const { manager, recognize, say, text } = setup(async () => '');
    say();
    await manager.stop();
    expect(recognize).toHaveBeenCalledTimes(1);
    expect(text()).toBe('from the recording');
  });
});
