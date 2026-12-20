import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const exec = promisify(execFile);

// Same container the user's WhisperSTT desktop app uses.
const PORT = 8001;
export function normalizeSttBaseUrl(value = '', port = PORT) {
  return String(value || `http://localhost:${port}`).trim().replace(/\/+$/, '');
}

export function isLocalSttUrl(value) {
  try {
    const host = new URL(normalizeSttBaseUrl(value)).hostname;
    return host === 'localhost' || host === '127.0.0.1' || host === '::1';
  } catch {
    return false;
  }
}

const STT_BASE_URL = normalizeSttBaseUrl(process.env.DECK_STT_URL);
const LOCAL_STT = isLocalSttUrl(STT_BASE_URL);
const NAME = 'stt-whisper-gui';
const IMAGE = 'stt-service:large'; // the image serves any Whisper model selected via WHISPER_MODEL
// large-v3-turbo decodes several times faster than large-v3 at close quality and needs far less VRAM.
const WHISPER_MODEL = process.env.DECK_WHISPER_MODEL || 'large-v3-turbo';
// The service translates every chunk unless the target equals the spoken language
// (ru and uk pass through each other). Helmdeck reads raw_text only, so pick a target that skips it.
const TRANSLATION_TARGETS = new Set(['ru', 'uk', 'en', 'cs', 'es', 'pl']);
export function sttTargetLanguage(language) {
  return TRANSLATION_TARGETS.has(language) ? language : 'ru';
}
const WHISPER_CACHE_VOLUME = 'stt-whisper-cache';
const HF_CACHE_VOLUME = 'stt-huggingface-cache';
const READY_TIMEOUT_SEC = 300;

const DEFAULT_IDLE_MINUTES = 30;
export const STT_IDLE_MS = Math.max(1, Number(process.env.DECK_STT_IDLE_MINUTES) || DEFAULT_IDLE_MINUTES) * 60_000;

const sessionId = `helmdeck-${process.pid}`;
let chunkCounter = 0;
let gpuVerified = false;
let startPromise = null;
let modelVerified = false;

// Fires onIdle once no activity was reported for idleMs. Every touch() pushes the deadline.
export function createIdleStop({ idleMs, onIdle, now = Date.now }) {
  let timer = null;
  let deadline = 0;
  const cancel = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    deadline = 0;
  };
  return {
    touch() {
      cancel();
      deadline = now() + idleMs;
      timer = setTimeout(() => {
        timer = null;
        deadline = 0;
        onIdle();
      }, idleMs);
      timer.unref?.();
    },
    cancel,
    deadline: () => deadline,
  };
}

const idleStop = createIdleStop({
  idleMs: STT_IDLE_MS,
  onIdle: () => {
    stopService().catch((err) => console.error('[stt] idle stop failed:', err?.message || err));
  },
});

// Any use of the local service (Helmdeck dictation, phone dictation, extensions) keeps it alive.
export function noteSttActivity() {
  if (LOCAL_STT) idleStop.touch();
}

async function isUp() {
  try {
    const res = await fetch(`${STT_BASE_URL}/docs`, {
      signal: AbortSignal.timeout(1500),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function ensureService(onStatus) {
  if (!startPromise) {
    startPromise = startServiceOnce(onStatus).finally(() => { startPromise = null; });
  }
  await startPromise;
  noteSttActivity();
}

async function startServiceOnce(onStatus) {
  // A container created earlier (or by the WhisperSTT app) may run another model: replace it once.
  if (LOCAL_STT && !modelVerified && await containerExists() && await containerModel() !== WHISPER_MODEL) {
    onStatus?.(`Switching Whisper model to ${WHISPER_MODEL}…`);
    await recreateContainer();
  } else if (await isUp()) {
    modelVerified = true;
    if (LOCAL_STT) await ensureGpu(onStatus);
    return;
  } else if (!LOCAL_STT) {
    throw new Error(`Remote STT is unavailable: ${STT_BASE_URL}`);
  } else {
    onStatus?.('Starting STT container…');
    if (await containerExists()) {
      try { await exec('docker', ['start', NAME]); }
      catch { await recreateContainer(); }
    } else {
      await recreateContainer();
    }
  }
  modelVerified = true;

  onStatus?.(`Loading Whisper model (${WHISPER_MODEL})…`);
  for (let i = 0; i < READY_TIMEOUT_SEC; i++) {
    if (await isUp()) {
      await ensureGpu(onStatus);
      return;
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`STT service did not start within ${READY_TIMEOUT_SEC} seconds`);
}

async function containerModel() {
  try {
    const { stdout } = await exec('docker', ['inspect', NAME, '--format', '{{range .Config.Env}}{{println .}}{{end}}']);
    const line = stdout.split('\n').find((entry) => entry.startsWith('WHISPER_MODEL='));
    return line ? line.slice('WHISPER_MODEL='.length).trim() : '';
  } catch {
    return '';
  }
}

async function containerExists() {
  try {
    const { stdout } = await exec('docker', ['inspect', NAME]);
    return !!stdout;
  } catch {
    return false;
  }
}

async function recreateContainer() {
  try { await exec('docker', ['rm', '-f', NAME]); } catch { /* already absent */ }
  try {
    await exec('docker', [
      'run', '-d',
      '--restart', 'no',
      '--gpus', 'all',
      '-p', `${PORT}:8000`,
      '--name', NAME,
      // The image's libcuda compat layer is older than the host driver (Error 803):
      // prefer the driver library mounted by nvidia-container-toolkit.
      '-e', 'LD_LIBRARY_PATH=/usr/lib/x86_64-linux-gnu:/usr/local/cuda/lib64',
      '-e', 'XDG_CACHE_HOME=/root/.cache',
      '-e', 'WHISPER_DEVICE=cuda',
      '-e', `WHISPER_MODEL=${WHISPER_MODEL}`,
      '-e', 'M2M100_DEVICE=cpu',
      '-e', 'OTEL_SDK_DISABLED=true',
      '-e', 'OTEL_TRACES_EXPORTER=none',
      '-e', 'OTEL_METRICS_EXPORTER=none',
      '-e', 'OTEL_LOGS_EXPORTER=none',
      '-v', `${WHISPER_CACHE_VOLUME}:/root/.cache/whisper`,
      '-v', `${HF_CACHE_VOLUME}:/root/.cache/huggingface`,
      IMAGE,
    ]);
    gpuVerified = false;
  } catch (err) {
    throw new Error(`Failed to start container ${IMAGE}: ${err.stderr || err.message}`);
  }
}

async function ensureGpu(onStatus) {
  if (gpuVerified) return;
  try {
    const { stdout } = await exec('docker', [
      'exec', NAME, 'python3', '-c',
      'import torch; print("CUDA_OK" if torch.cuda.is_available() else "CUDA_MISSING")',
    ]);
    if (stdout.includes('CUDA_OK')) {
      gpuVerified = true;
      return;
    }
  } catch { /* fall through and recreate */ }

  onStatus?.('STT container is not using CUDA; recreating with GPU…');
  await recreateContainer();
  for (let i = 0; i < READY_TIMEOUT_SEC; i++) {
    if (await isUp()) break;
    await new Promise((r) => setTimeout(r, 1000));
  }
  const { stdout } = await exec('docker', [
    'exec', NAME, 'python3', '-c',
    'import torch; assert torch.cuda.is_available(); print(torch.cuda.get_device_name(0))',
  ]);
  gpuVerified = true;
  onStatus?.(`STT GPU ready: ${stdout.trim()}`);
}

export async function stopService() {
  idleStop.cancel();
  if (!LOCAL_STT) return { stopped: false, reason: 'remote' };
  if (startPromise) await startPromise.catch(() => {});
  try {
    await exec('docker', ['stop', NAME]);
  } catch (err) {
    if (!(await containerExists())) return { stopped: false, reason: 'absent' };
    throw new Error(`Failed to stop ${NAME}: ${err.stderr || err.message}`);
  }
  return { stopped: true };
}

export async function sttStatus() {
  const running = await isUp();
  const deadline = idleStop.deadline();
  return {
    local: LOCAL_STT,
    running,
    starting: !!startPromise,
    model: WHISPER_MODEL,
    idleMinutes: STT_IDLE_MS / 60_000,
    idleStopAt: running && deadline ? new Date(deadline).toISOString() : null,
  };
}

// Helmdeck may start while the container is still up from earlier: arm the idle stop for it too.
export async function watchExistingService() {
  if (LOCAL_STT && await isUp()) noteSttActivity();
}

export async function transcribe(wavBuffer, targetLang = 'ru') {
  noteSttActivity();
  const language = String(targetLang || '').trim();
  const form = new FormData();
  form.append('session_id', sessionId);
  form.append('chunk_id', String(++chunkCounter));
  // An empty language lets Whisper detect it.
  form.append('language', language);
  form.append('target_language', sttTargetLanguage(language));
  form.append('file', new Blob([wavBuffer], { type: 'audio/wav' }), 'audio.wav');

  const res = await fetch(`${STT_BASE_URL}/chunk/`, {
    method: 'POST',
    body: form,
    signal: AbortSignal.timeout(120000),
  });
  if (!res.ok) throw new Error(`STT service returned ${res.status}`);
  const json = await res.json();
  return json.raw_text || '';
}
