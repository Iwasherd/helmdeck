import { spawn } from 'node:child_process';
import { transcribe as sttTranscribe } from './stt.js';

// Microphone capture runs through PipeWire (pw-record) in the main process.
// That avoids browser getUserMedia, which tags the stream as "communication"
// and makes the system duck other audio.
const RATE = 16000;
const FRAME_MS = 100;
const FRAME_SAMPLES = (RATE * FRAME_MS) / 1000; // 1600
const FRAME_BYTES = FRAME_SAMPLES * 2; // s16

const VAD_THRESHOLD = 0.012;
const SILENCE_FLUSH_MS = 500;
const MAX_SEGMENT_MS = 8000;
const MIN_SEGMENT_MS = 350;
const INTERIM_EVERY_MS = 800;
// Whisper invents phrases ("Thank you", "Subscribe") for silence and short noise. Skip segments
// with too little voiced audio and cut long silence before and after the speech.
const MIN_VOICED_MS = 300;
const PAD_FRAMES = 3;
// The refiner gets blocks of whole phrases. Longer blocks give better context and cost less;
// shorter blocks keep the wait after the recording short.
const REFINE_BLOCK_MS = 20_000;

export function float32ToPcm16(input, sourceRate = RATE) {
  let samples;
  if (input instanceof Float32Array) samples = input;
  else if (input instanceof ArrayBuffer) samples = new Float32Array(input);
  else if (ArrayBuffer.isView(input)) {
    samples = new Float32Array(input.buffer, input.byteOffset, Math.floor(input.byteLength / Float32Array.BYTES_PER_ELEMENT));
  } else if (Array.isArray(input)) samples = Float32Array.from(input);
  else samples = new Float32Array(0);
  const rate = Number(sourceRate) > 0 ? Number(sourceRate) : RATE;
  const ratio = rate / RATE;
  const count = Math.max(0, Math.floor(samples.length / ratio));
  const pcm = Buffer.alloc(count * 2);
  for (let i = 0; i < count; i++) {
    const start = Math.min(samples.length - 1, Math.floor(i * ratio));
    const end = Math.min(samples.length, Math.max(start + 1, Math.floor((i + 1) * ratio)));
    let sum = 0;
    for (let j = start; j < end; j++) sum += samples[j];
    const sample = Math.max(-1, Math.min(1, sum / Math.max(1, end - start)));
    pcm.writeInt16LE(Math.round(sample < 0 ? sample * 32768 : sample * 32767), i * 2);
  }
  return pcm;
}

function buildWav(pcm) {
  const len = pcm.length;
  const buf = Buffer.alloc(44 + len);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + len, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(RATE, 24);
  buf.writeUInt32LE(RATE * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(len, 40);
  pcm.copy(buf, 44);
  return buf;
}

export class DictationManager {
  constructor({ emit, transcribe = sttTranscribe, getRefiner = () => null, useWhisper = () => true, getLive = () => null }) {
    this.emit = emit; // (channel, payload)
    this.transcribe = transcribe;
    // Returns a slower, more exact (wav, lang) => text, or null when it is turned off.
    this.getRefiner = getRefiner;
    this.useWhisper = useWhisper; // false: no drafts, the refiner alone writes the text
    this.getLive = getLive; // returns open({ lang, onText, onError }) of a live recognizer, or null
    this.latest = null; // the newest recording; late results of older ones are dropped
    this.proc = null;
    this.pipeline = null;
    this.externalCapture = false;
  }

  start(lang = 'ru', { capture = 'native' } = {}) {
    if (this.pipeline) return { capture: this.externalCapture ? 'renderer' : 'native' };
    const pipeline = this._createPipeline(lang);
    this.pipeline = pipeline;
    this.latest = pipeline;
    this.externalCapture = capture === 'renderer' || capture === 'external';
    if (this.externalCapture) return { capture };

    let proc;
    try {
      proc = spawn('pw-record', ['--rate', String(RATE), '--channels', '1', '--format', 's16', '-']);
    } catch (err) {
      this.pipeline = null;
      this.emit('dict:error', { message: `pw-record failed to start: ${err.message}` });
      return { capture: 'unavailable' };
    }
    this.proc = proc;
    proc.stdout.on('data', (buf) => pipeline.ingest(buf));
    proc.on('error', (err) => {
      if (this.proc === proc) {
        this.proc = null;
        this.pipeline = null;
      }
      this.emit('dict:error', { message: `pw-record: ${err.message}` });
    });
    return { capture: 'native' };
  }

  pushAudio(samples, sampleRate) {
    if (!this.externalCapture || !this.pipeline) return;
    this.pipeline.ingest(float32ToPcm16(samples, sampleRate));
  }

  // Raw 16 kHz mono s16le PCM, e.g. streamed from the phone.
  pushPcm16(buffer) {
    if (!this.externalCapture || !this.pipeline || !buffer?.length) return;
    this.pipeline.ingest(Buffer.from(buffer));
  }

  _createPipeline(lang) {
    let pipeline;

    let leftover = Buffer.alloc(0);
    let segChunks = [];
    let segMs = 0;
    let speech = false;
    let silenceMs = 0;
    let sinceInterim = 0;
    let segId = 0;
    let interimBusy = false;
    let firstVoiced = -1;
    let lastVoiced = -1;
    let voicedMs = 0;

    const voicedAudio = () => Buffer.concat(segChunks.slice(
      Math.max(0, firstVoiced - PAD_FRAMES),
      Math.min(segChunks.length, lastVoiced + 1 + PAD_FRAMES),
    ));

    const resetSegment = () => {
      segChunks = []; segMs = 0; speech = false; silenceMs = 0; sinceInterim = 0;
      firstVoiced = -1; lastVoiced = -1; voicedMs = 0;
    };

    let refine = this.getRefiner();
    const drafting = !refine || this.useWhisper();
    // With a live recognizer the blocks are only kept, in case it fails.
    let live = null;
    let hadLive = false;
    let released = false;
    let blocks = [];
    let block = []; // phrases that wait for the refiner: { id, pcm, text: Promise of the draft or null }
    const jobs = new Set();

    const emitFinal = (id, text) => {
      if (this.latest === pipeline) this.emit('dict:final', { id, text });
    };

    const track = (id, work) => {
      this.emit('dict:pending', { id, delta: 1 });
      const job = work
        .catch((e) => this.emit('dict:error', { message: String(e.message || e) }))
        .finally(() => {
          jobs.delete(job);
          this.emit('dict:pending', { id, delta: -1 });
        });
      jobs.add(job);
    };

    const flush = () => {
      if (!speech || segMs < MIN_SEGMENT_MS || voicedMs < MIN_VOICED_MS) return;
      const pcm = voicedAudio();
      const id = segId;
      let text = null;
      if (drafting) {
        text = this.transcribe(buildWav(pcm), lang).then((t) => (t || '').trim());
        track(id, text.then((t) => emitFinal(id, t)));
      }
      if (!refine) return;
      // The live text has id 0, so the first recorded phrase must replace it.
      block.push({ id: hadLive && !blocks.length && !block.length && !released ? 0 : id, pcm, text });
      if (block.reduce((bytes, phrase) => bytes + phrase.pcm.length, 0) >= (REFINE_BLOCK_MS * RATE * 2) / 1000) closeBlock();
    };

    const closeBlock = () => {
      if (block.length) blocks.push(block);
      block = [];
      if (!live) refineBlocks();
    };

    const refineBlocks = () => {
      if (blocks.length) released = true;
      blocks.splice(0).forEach(refineBlock);
    };

    // Replaces the text of a block: the first phrase gets the refined text, the others become empty.
    const refineBlock = (phrases) => {
      if (!refine) return;
      const refined = refine(buildWav(Buffer.concat(phrases.map((phrase) => phrase.pcm))), lang);
      track(phrases[0].id, (async () => {
        const [result, ...drafts] = await Promise.allSettled([refined, ...phrases.map((phrase) => phrase.text)]);
        if (result.status === 'rejected') {
          if (!drafting) throw new Error(`OpenAI did not recognize the speech. ${result.reason?.message || result.reason}`);
          if (!refine) return; // reported once for the whole recording
          refine = null;
          throw new Error(`OpenAI did not refine the text, the Whisper text stays. ${result.reason?.message || result.reason}`);
        }
        const text = result.value.trim();
        const nothingSaid = drafting && drafts.every((draft) => draft.status === 'fulfilled' && !draft.value);
        if (!text || nothingSaid) return;
        phrases.forEach((phrase, i) => emitFinal(phrase.id, i ? '' : text));
      })());
    };

    const finishLive = async () => {
      const text = await live.finish().catch(() => ''); // onError has reported the reason
      live = null;
      if (!text) refineBlocks();
      else if (this.latest === pipeline) this.emit('dict:final', { id: 0, text });
    };

    const finish = async () => {
      flush();
      closeBlock();
      if (live) track(0, finishLive());
      while (jobs.size) await Promise.all(jobs);
    };

    const ingest = (buf) => {
      leftover = leftover.length ? Buffer.concat([leftover, buf]) : buf;
      while (leftover.length >= FRAME_BYTES) {
        const frame = leftover.subarray(0, FRAME_BYTES);
        leftover = leftover.subarray(FRAME_BYTES);
        live?.push(frame);

        let sum = 0;
        for (let i = 0; i < FRAME_BYTES; i += 2) {
          const s = frame.readInt16LE(i) / 32768;
          sum += s * s;
        }
        const rms = Math.sqrt(sum / FRAME_SAMPLES);

        segChunks.push(Buffer.from(frame));
        segMs += FRAME_MS;
        sinceInterim += FRAME_MS;
        if (rms > VAD_THRESHOLD) {
          speech = true;
          silenceMs = 0;
          if (firstVoiced < 0) firstVoiced = segChunks.length - 1;
          lastVoiced = segChunks.length - 1;
          voicedMs += FRAME_MS;
        } else silenceMs += FRAME_MS;

        // Live draft of the current segment
        if (drafting && speech && voicedMs >= MIN_VOICED_MS && !interimBusy && sinceInterim >= INTERIM_EVERY_MS && segMs >= 600) {
          interimBusy = true;
          sinceInterim = 0;
          const wav = buildWav(voicedAudio());
          const id = segId;
          this.transcribe(wav, lang)
            .then((t) => { if (id === segId && this.pipeline === pipeline) this.emit('dict:interim', { id, text: (t || '').trim() }); })
            .catch(() => {})
            .finally(() => { interimBusy = false; });
        }

        const pauseHit = speech && silenceMs >= SILENCE_FLUSH_MS;
        const tooLong = segMs >= MAX_SEGMENT_MS;
        if (pauseHit || (tooLong && speech)) {
          flush();
          segId++;
          resetSegment();
        } else if (tooLong) {
          resetSegment();
        }
      }
    };

    pipeline = { ingest, finish };
    live = this.getLive()?.({
      lang,
      onText: (text) => { if (live && this.latest === pipeline) this.emit('dict:interim', { id: 0, text }); },
      onError: (error) => {
        live = null;
        this.emit('dict:error', { message: `No live text, it comes after the recording. ${error.message || error}` });
        refineBlocks();
      },
    }) || null;
    hadLive = !!live;
    return pipeline;
  }

  // Resolves when the text of the whole recording is final.
  stop() {
    if (!this.pipeline) return Promise.resolve();
    const finished = this.pipeline.finish();
    if (this.proc) this.proc.kill('SIGTERM');
    this.proc = null;
    this.pipeline = null;
    this.externalCapture = false;
    return finished;
  }
}
