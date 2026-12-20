import { startRemoteRelayServer } from '../remote/relay-server.js';

const DEFAULT_PORT = 8787;

function isLocalUrl(url) {
  try {
    const host = new URL(url).hostname;
    return host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0' || host.endsWith('.local');
  } catch {
    return true;
  }
}

export class RemoteLocalRelay {
  constructor({ port = DEFAULT_PORT, emit = () => {}, log = () => {} } = {}) {
    this.port = port;
    this.emit = emit;
    this.log = log;
    this.relay = null;
  }

  status() {
    return {
      running: !!this.relay,
      port: this.relay?.port || this.port,
      urls: this.relay?.urls || [],
    };
  }

  async start() {
    if (!this.relay) {
      this.relay = await startRemoteRelayServer({ port: this.port, host: '0.0.0.0' });
      this.emit({ type: 'local-relay-status', payload: this.status() });
    }
    return this.status();
  }

  async stop() {
    if (this.relay) {
      const relay = this.relay;
      this.relay = null;
      await relay.close();
    }
    this.emit({ type: 'local-relay-status', payload: this.status() });
    return this.status();
  }

  preferredUrl(fallback = '') {
    if (fallback && !isLocalUrl(fallback)) return fallback;
    return this.relay?.urls?.[0] || fallback || `http://localhost:${this.port}`;
  }
}
