import { BrowserWindow } from 'electron';

// WebRTC sender for speech. Node has no WebRTC, so a hidden page owns the connection.
// The page never opens the microphone and never plays the remote audio.
const PAGE = `
  const ctx = new AudioContext({ sampleRate: 16000, sinkId: { type: 'none' } });
  const out = ctx.createMediaStreamDestination();
  const pc = new RTCPeerConnection();
  pc.addTrack(out.stream.getAudioTracks()[0], out.stream);
  pc.createDataChannel('oai-events');
  const FRAME = 1600;
  let at = 0;
  window.peer = {
    async offer() {
      await ctx.resume();
      await pc.setLocalDescription(await pc.createOffer());
      if (pc.iceGatheringState !== 'complete') {
        await new Promise((resolve) => {
          pc.onicegatheringstatechange = () => { if (pc.iceGatheringState === 'complete') resolve(); };
          setTimeout(resolve, 2000);
        });
      }
      return pc.localDescription.sdp;
    },
    async connect(sdp) {
      const connected = new Promise((resolve, reject) => {
        pc.onconnectionstatechange = () => {
          if (pc.connectionState === 'connected') resolve();
          if (pc.connectionState === 'failed') reject(new Error('The speech connection failed'));
        };
      });
      await pc.setRemoteDescription({ type: 'answer', sdp });
      await connected;
    },
    // Plays 16 kHz mono s16le into the connection and returns the milliseconds that are still queued.
    push(base64) {
      const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
      const pcm = new Int16Array(bytes.buffer, 0, bytes.length >> 1);
      for (let start = 0; start < pcm.length; start += FRAME) {
        const samples = Float32Array.from(pcm.subarray(start, start + FRAME), (value) => value / 32768);
        const loudness = Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length);
        // Speech recorded before the connection was ready is late: pauses are skipped to catch up.
        if (at - ctx.currentTime > 0.4 && loudness < 0.008) continue;
        const buffer = ctx.createBuffer(1, samples.length, 16000);
        buffer.copyToChannel(samples, 0);
        const source = ctx.createBufferSource();
        source.buffer = buffer;
        source.connect(out);
        at = Math.max(at, ctx.currentTime + 0.05);
        source.start(at);
        at += buffer.duration;
      }
      return Math.max(0, (at - ctx.currentTime) * 1000);
    },
  };
`;

export async function openSpeechPeer() {
  const page = new BrowserWindow({
    show: false,
    webPreferences: { backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required' },
  });
  const run = (code) => page.webContents.executeJavaScript(code);
  try {
    await page.loadURL('data:text/html,<title>Helmdeck speech</title>');
    await run(`${PAGE}; undefined`);
    return {
      offer: () => run('peer.offer()'),
      connect: (sdp) => run(`peer.connect(${JSON.stringify(sdp)})`),
      push: (pcm) => run(`peer.push(${JSON.stringify(pcm.toString('base64'))})`),
      close: () => { if (!page.isDestroyed()) page.destroy(); },
    };
  } catch (error) {
    page.destroy();
    throw error;
  }
}
