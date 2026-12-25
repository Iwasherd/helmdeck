import { tmpdir } from 'node:os';
import { languageName } from './codex-stt.js';

// Live speech recognition on the ChatGPT subscription through a Codex voice session.
// The voice model is an assistant: it hands spoken requests over to the agent of its thread.
// Dictation must never start work, so the thread names a model that does not exist. Every
// handover then fails before the agent can run a command or a tool. Prompts do not prevent this.
const NO_AGENT_MODEL = 'helmdeck-dictation-has-no-agent';
const PROMPT = 'You are a silent transcription microphone, not an assistant. The user dictates text for another program. Never speak and never reply.';
// Without the language the session can write Russian speech in Ukrainian or Slovak.
const promptFor = (language) => (language
  ? `${PROMPT} The user speaks ${language}. Transcribe the speech in ${language} only.`
  : PROMPT);
const CONNECT_TIMEOUT_MS = 10_000;
const QUIET_MS = 1200; // no new words for this long after the last audio: the text is complete
const FINISH_TIMEOUT_MS = 6_000;
const TAIL = Buffer.alloc(16_000 * 2 * 0.6); // silence that lets the last word end

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

function withTimeout(promise, ms, message) {
  let timer;
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// Joins the user turns of a voice session into one text.
export class LiveTranscript {
  constructor() {
    this.turns = [];
    this.current = '';
  }

  delta(text) { this.current += text; }

  // The final text of a turn can arrive after the first words of the next one.
  done(text) {
    this.current = this.current.startsWith(text) ? this.current.slice(text.length) : '';
    this.turns.push(text);
  }

  get text() {
    const clean = (value) => value.replace(/\[[a-z ]+\]/g, ' ').replace(/\s+/g, ' ').replace(/ ([.,!?;:…])/g, '$1').trim();
    return [...this.turns, this.current].map(clean).filter(Boolean)
      .reduce((all, turn) => (all && /[\p{L}\p{N}]$/u.test(all) && /^\p{Lu}/u.test(turn) ? `${all}. ${turn}` : `${all} ${turn}`), '')
      .trim();
  }
}

// open({ lang, onText, onError }) starts at once: push() accepts audio while the session still connects.
export function createLiveTranscriber(codex, openPeer) {
  return ({ lang = '', onText, onError }) => {
    const transcript = new LiveTranscript();
    let peer = null;
    let threadId = null;
    let unlisten = () => {};
    let connected = false;
    let closed = false;
    let done = false; // the caller has the text or gave up: later errors do not matter
    let early = [];
    let queuedUntil = 0;
    let lastWord = 0;
    let fail;
    const failure = new Promise((_, reject) => { fail = reject; });
    failure.catch(() => {});

    const send = async (pcm) => {
      const queuedMs = await peer.push(pcm);
      queuedUntil = Date.now() + queuedMs;
    };

    const close = () => {
      if (closed) return;
      closed = true;
      unlisten();
      peer?.close();
      if (!threadId) return;
      codex.request('thread/realtime/stop', { threadId }).catch(() => {})
        .then(() => codex.request('thread/unsubscribe', { threadId })).catch(() => {});
    };

    const connect = async () => {
      peer = await openPeer();
      if (closed) { peer.close(); return; }
      const [sdp, started] = await Promise.all([
        peer.offer(),
        codex.request('thread/start', {
          model: NO_AGENT_MODEL, cwd: tmpdir(), ephemeral: true, sandbox: 'read-only', approvalPolicy: 'never',
        }),
      ]);
      threadId = started.thread.id;
      if (closed) { codex.request('thread/unsubscribe', { threadId }).catch(() => {}); return; }
      const answer = new Promise((resolve) => {
        unlisten = codex.onThread(threadId, ({ method, params }) => {
          if (method === 'thread/realtime/sdp') resolve(params.sdp);
          else if (method === 'thread/realtime/error') fail(new Error(params.message));
          else if (method === 'thread/realtime/closed') fail(new Error('The voice session ended'));
          else if (params.role === 'user' && /^thread\/realtime\/transcript\/(delta|done)$/.test(method)) {
            if (method.endsWith('delta')) transcript.delta(params.delta);
            else transcript.done(params.text);
            lastWord = Date.now();
            onText(transcript.text);
          }
        });
      });
      await codex.request('thread/realtime/start', {
        threadId,
        version: 'v3',
        outputModality: 'audio',
        prompt: promptFor(languageName(lang)),
        includeStartupContext: false,
        clientManagedHandoffs: true,
        transport: { type: 'webrtc', sdp },
      });
      await peer.connect(await answer);
      const audio = Buffer.concat(early);
      early = [];
      connected = true;
      if (audio.length) await send(audio);
    };

    const ready = withTimeout(Promise.race([connect(), failure]), CONNECT_TIMEOUT_MS, 'The voice session did not connect');
    // The recording goes on without live text; the caller falls back to recorded blocks.
    Promise.race([failure, ready.then(() => failure)]).catch((error) => {
      if (done) return;
      done = true;
      close();
      onError(error);
    });

    return {
      push(pcm) {
        if (closed) return;
        if (connected) send(pcm).catch(fail);
        else early.push(pcm);
      },
      // Resolves with the complete text.
      async finish() {
        try {
          await ready;
          await Promise.race([send(TAIL), failure]);
          await Promise.race([sleep(Math.max(0, queuedUntil - Date.now())), failure]);
          const drained = Date.now();
          while (Date.now() - Math.max(drained, lastWord) < QUIET_MS && Date.now() - drained < FINISH_TIMEOUT_MS) await sleep(100);
          done = true;
          return transcript.text;
        } finally {
          close();
        }
      },
      close() {
        done = true;
        close();
      },
    };
  };
}
