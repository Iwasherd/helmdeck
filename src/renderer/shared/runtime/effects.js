export function createLatestEffectQueue(name = 'effects') {
  let token = 0;
  const timers = new Set();

  function clearTimers() {
    for (const timer of timers) clearTimeout(timer);
    timers.clear();
  }

  function restart() {
    clearTimers();
    token += 1;
    return token;
  }

  function cancel() {
    restart();
  }

  function isCurrent(ownerToken) {
    return ownerToken === token;
  }

  function schedule(ownerToken, delay, effect, label = 'effect') {
    const timer = setTimeout(() => {
      timers.delete(timer);
      if (!isCurrent(ownerToken)) return;
      Promise.resolve()
        .then(() => effect({ isCurrent: () => isCurrent(ownerToken) }))
        .catch((err) => console.warn(`[${name}] ${label} failed`, err));
    }, delay);
    timers.add(timer);
    return timer;
  }

  return { restart, cancel, isCurrent, schedule };
}
