const readyViews = new WeakSet();
const pendingViews = new WeakMap();

export function waitForWebview(view, timeoutMs = 10000) {
  if (readyViews.has(view)) return Promise.resolve(view);
  if (pendingViews.has(view)) return pendingViews.get(view);
  // A view may already have emitted dom-ready before this adapter was mounted.
  // Electron throws from getURL while the guest has not attached yet.
  try {
    view.getURL();
    readyViews.add(view);
    return Promise.resolve(view);
  } catch { /* wait for the first dom-ready */ }
  const promise = new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      view.removeEventListener('dom-ready', onReady);
      view.removeEventListener('destroyed', onDestroyed);
      pendingViews.delete(view);
    };
    const onReady = () => { cleanup(); readyViews.add(view); resolve(view); };
    const onDestroyed = () => { cleanup(); reject(new Error('Browser view was closed before it became ready')); };
    const timer = setTimeout(() => { cleanup(); reject(new Error('Browser view did not become ready within 10 seconds')); }, timeoutMs);
    view.addEventListener('dom-ready', onReady);
    view.addEventListener('destroyed', onDestroyed);
  });
  pendingViews.set(view, promise);
  return promise;
}
