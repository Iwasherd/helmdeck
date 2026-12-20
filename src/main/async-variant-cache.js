export class AsyncVariantCache {
  constructor({ ttlMs = 0, normalize = (value) => value } = {}) {
    this.ttlMs = ttlMs;
    this.normalize = normalize;
    this.states = new Map();
  }

  state(key) {
    if (!this.states.has(key)) this.states.set(key, { ts: 0, value: undefined, inflight: null });
    return this.states.get(key);
  }

  async get(key, loader) {
    const state = this.state(key);
    if (state.value !== undefined && Date.now() - state.ts < this.ttlMs) {
      return { value: state.value, source: 'cache' };
    }
    if (state.inflight) {
      return { value: this.normalize(await state.inflight), source: 'joined' };
    }

    const request = Promise.resolve().then(loader).then(this.normalize);
    state.inflight = request;
    try {
      const value = await request;
      state.value = value;
      state.ts = Date.now();
      return { value, source: 'loaded' };
    } finally {
      if (state.inflight === request) state.inflight = null;
    }
  }
}
