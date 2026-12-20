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
  const start = (transcribe) => {
    const events = [];
    const manager = new DictationManager({ emit: (channel, payload) => events.push({ channel, ...payload }), transcribe });
    manager.start('ru', { capture: 'external' });
    return { manager, events };
  };

  it('ignores a short noise burst instead of sending silence to Whisper', () => {
    const transcribe = vi.fn(async () => 'Thank you');
    const { manager } = start(transcribe);
    manager.pushPcm16(pcm(1000, 0));
    manager.pushPcm16(pcm(200, 0.3));
    manager.pushPcm16(pcm(1000, 0));
    manager.stop();
    expect(transcribe).not.toHaveBeenCalled();
  });

  it('cuts long silence around the speech', () => {
    const transcribe = vi.fn(async () => 'text');
    const { manager } = start(transcribe);
    manager.pushPcm16(pcm(3000, 0));
    manager.pushPcm16(pcm(1000, 0.3));
    manager.pushPcm16(pcm(800, 0));
    manager.stop();
    // The last call is the final segment; earlier calls are live drafts.
    const wav = transcribe.mock.calls.at(-1)[0];
    const audioMs = ((wav.length - 44) / 2 / RATE) * 1000;
    // 1000 ms of speech plus up to 300 ms of padding on each side.
    expect(audioMs).toBeGreaterThanOrEqual(1000);
    expect(audioMs).toBeLessThanOrEqual(1600);
  });
});
