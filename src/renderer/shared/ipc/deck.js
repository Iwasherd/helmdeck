// The single boundary to the preload `deck` bridge (window.deck, see src/preload/index.cjs).
// Only this module touches the `deck` global; everything else imports from here.
//
// Why a Proxy: preload exposes ~80 methods and grows over time — a Proxy covers them all
// without a hand-maintained list. On SEND we strip Svelte $state proxies from plain objects
// (structured-clone can't clone proxies → "An object could not be cloned"); subscription
// callbacks (on*) and non-plain values (ArrayBuffer, Blob, …) pass through untouched.
//
// Subscriptions deck.onX add a listener with no unsubscribe (ipcRenderer.on) — register them
// exactly once (they live in app.js for now; moving to initSubscriptions() in Phase 4).

import { snapshot } from '../../lib/uiStore.svelte.js';

// Strip proxies only from plain objects/arrays (where $state lives). Everything else —
// primitives, functions, ArrayBuffer/Blob/File/Map/Set/Date — passes through unchanged.
function clone(x) {
  if (x === null || typeof x !== 'object') return x;
  if (Array.isArray(x) || Object.prototype.toString.call(x) === '[object Object]') return snapshot(x);
  return x;
}

const deck = new Proxy(Object.create(null), {
  get(_t, m) {
    const bridge = globalThis.deck;
    const fn = bridge?.[m];
    if (typeof fn !== 'function') return fn;
    return String(m).startsWith('on')
      ? (...args) => fn.apply(bridge, args)              // subscription: callback as-is
      : (...args) => fn.apply(bridge, args.map(clone));  // send: strip proxies
  },
});

export default deck;
