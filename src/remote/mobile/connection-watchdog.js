// Browser WebSockets expose no ping/pong API. Verify the whole route to Helmdeck
// with an encrypted RPC, and replace silent sockets after returning from sleep.
export function createConnectionWatchdog({
  isReady,
  probe,
  reconnect,
  isVisible = () => document.visibilityState !== 'hidden',
  now = () => Date.now(),
  intervalMs = 10000,
  probeIntervalMs = 20000,
  timeoutMs = 60000,
  handshakeTimeoutMs = 20000,
}) {
  let timer = null;
  let running = false;
  let lastActivity = 0;
  let lastProbe = 0;

  function stop() {
    running = false;
    clearInterval(timer);
    timer = null;
  }

  function tick(forceProbe = false) {
    if (!running || !isVisible()) return;
    const time = now();
    const ready = isReady();
    if (time - lastActivity >= (ready ? timeoutMs : handshakeTimeoutMs)) {
      stop();
      reconnect();
      return;
    }
    if (ready && (forceProbe || time - lastProbe >= probeIntervalMs)) {
      lastProbe = time;
      // A response (including an RPC error) proves liveness through touch().
      // A rejected send or timeout must not mark the connection alive.
      Promise.resolve().then(probe).catch(() => {});
    }
  }

  function start() {
    stop();
    running = true;
    lastActivity = lastProbe = now();
    timer = setInterval(tick, intervalMs);
  }

  return { start, stop, touch: () => { lastActivity = now(); }, wake: () => tick(true), tick };
}
