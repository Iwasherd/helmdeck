import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';

const __dirname = dirname(fileURLToPath(import.meta.url));
const mobileDir = join(__dirname, 'mobile');

// The application transport chunks encrypted messages below this boundary.
// Keep the public relay strict so an unauthenticated peer cannot reserve tens
// of megabytes with a single frame.
export const DEFAULT_MAX_PAYLOAD_BYTES = 8 * 1024 * 1024;
export const DEFAULT_HEARTBEAT_INTERVAL_MS = 25 * 1000;

const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
};

function send(res, code, body, type = 'text/plain; charset=utf-8') {
  res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(body);
}

function localUrls(port) {
  const urls = [`http://localhost:${port}`];
  for (const items of Object.values(networkInterfaces())) {
    for (const item of items || []) {
      if (item.family === 'IPv4' && !item.internal) urls.push(`http://${item.address}:${port}`);
    }
  }
  return [...new Set(urls)];
}

export function createRemoteRelayServer({
  mobileRoot = mobileDir,
  maxPayload = DEFAULT_MAX_PAYLOAD_BYTES,
  maxClients = 128,
  idleTimeoutMs = 5 * 60 * 1000,
  heartbeatIntervalMs = DEFAULT_HEARTBEAT_INTERVAL_MS,
  log = () => {},
} = {}) {
  const desktops = new Map();
  const phones = new Map();
  let nextPhone = 0;

  function staticFile(req, res) {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    let pathname = url.pathname;
    if (pathname === '/remote/health') pathname = '/health';
    if (pathname.startsWith('/remote/')) pathname = pathname.slice('/remote'.length) || '/';
    if (pathname === '/health') return send(res, 200, JSON.stringify({ status: 'ok' }), 'application/json; charset=utf-8');
    const rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname.slice(1));
    const path = join(mobileRoot, rel);
    if (!path.startsWith(mobileRoot) || !existsSync(path)) return send(res, 404, 'not found');
    send(res, 200, readFileSync(path), types[extname(path)] || 'application/octet-stream');
  }

  const server = createServer(staticFile);
  const wss = new WebSocketServer({ noServer: true, maxPayload });

  function sendJson(ws, message) {
    if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
  }

  function closeWith(ws, reason) {
    try { ws.close(1008, reason); } catch { /* already closed */ }
  }

  function closePhonesForDesktop(desktopId, reason) {
    for (const phone of phones.values()) {
      if (phone.meta?.desktopId !== desktopId) continue;
      try { phone.close(1012, reason); } catch { /* already closed */ }
    }
  }

  wss.on('connection', (ws) => {
    if (wss.clients.size > maxClients) {
      closeWith(ws, 'server busy');
      return;
    }
    ws.meta = { role: null, desktopId: null, sessionId: null };
    ws.lastSeen = Date.now();
    ws.idleTimer = setInterval(() => {
      if (Date.now() - ws.lastSeen > idleTimeoutMs) {
        try { ws.terminate(); } catch { /* already closed */ }
        return;
      }
      if (ws.readyState === WebSocket.OPEN) {
        try { ws.ping(); } catch { /* close handler performs cleanup */ }
      }
    }, Math.max(1000, heartbeatIntervalMs));
    ws.idleTimer.unref?.();
    ws.on('pong', () => { ws.lastSeen = Date.now(); });
    // `ws` emits an error before closing a connection whose frame exceeds
    // maxPayload. Without a listener that error terminates the relay process,
    // leaving nginx to return 503 for every desktop and phone.
    ws.on('error', (error) => {
      log('[remote-relay] peer error:', error?.message || error);
    });
    ws.on('message', (raw) => {
      ws.lastSeen = Date.now();
      let msg;
      try { msg = JSON.parse(String(raw)); } catch { closeWith(ws, 'bad json'); return; }

      if (msg.type === 'desktop:hello') {
        const desktopId = String(msg.desktopId || '');
        if (!desktopId) return closeWith(ws, 'missing desktopId');
        const previous = desktops.get(desktopId);
        ws.meta = { role: 'desktop', desktopId, sessionId: null };
        desktops.set(desktopId, ws);
        if (previous && previous !== ws) {
          try { previous.close(1012, 'desktop reconnected'); } catch { /* ignore */ }
        }
        sendJson(ws, { type: 'relay:desktop-ready', desktopId });
        return;
      }

      if (msg.type === 'phone:hello') {
        const desktopId = String(msg.desktopId || '');
        if (!desktopId) return closeWith(ws, 'missing desktopId');
        const desktop = desktops.get(desktopId);
        if (!desktop || desktop.readyState !== WebSocket.OPEN) return closeWith(ws, 'desktop offline');
        const sessionId = `ph-${Date.now().toString(36)}-${++nextPhone}`;
        ws.meta = { role: 'phone', desktopId, sessionId };
        phones.set(sessionId, ws);
        sendJson(ws, { type: 'relay:phone-ready', desktopId, sessionId });
        sendJson(desktop, { type: 'relay:phone-open', desktopId, sessionId });
        return;
      }

      if (ws.meta.role === 'phone') {
        const desktop = desktops.get(ws.meta.desktopId);
        if (!desktop || desktop.readyState !== WebSocket.OPEN) return closeWith(ws, 'desktop offline');
        sendJson(desktop, { ...msg, desktopId: ws.meta.desktopId, relaySessionId: ws.meta.sessionId });
        return;
      }

      if (ws.meta.role === 'desktop') {
        const sessionId = String(msg.toSessionId || msg.relaySessionId || '');
        const phone = phones.get(sessionId);
        if (phone?.readyState === WebSocket.OPEN) sendJson(phone, { ...msg, relaySessionId: sessionId });
        return;
      }

      closeWith(ws, 'hello required');
    });

    ws.on('close', () => {
      clearInterval(ws.idleTimer);
      if (ws.meta.role === 'desktop' && desktops.get(ws.meta.desktopId) === ws) {
        desktops.delete(ws.meta.desktopId);
        closePhonesForDesktop(ws.meta.desktopId, 'desktop disconnected');
      }
      if (ws.meta.role === 'phone') {
        phones.delete(ws.meta.sessionId);
        sendJson(desktops.get(ws.meta.desktopId), { type: 'relay:phone-close', relaySessionId: ws.meta.sessionId });
      }
    });
  });

  server.on('upgrade', (req, socket, head) => {
    const pathname = new URL(req.url, `http://${req.headers.host || 'localhost'}`).pathname;
    if (pathname !== '/ws' && pathname !== '/remote/ws') {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
  });

  return {
    listen({ port = 8787, host = '0.0.0.0' } = {}) {
      return new Promise((resolve, reject) => {
        const onError = (err) => { server.off('listening', onListen); reject(err); };
        const onListen = () => {
          server.off('error', onError);
          const address = server.address();
          const actualPort = typeof address === 'object' && address ? address.port : port;
          resolve({
            server,
            wss,
            host,
            port: actualPort,
            urls: localUrls(actualPort),
            close: () => new Promise((done) => server.close(() => done())),
          });
        };
        server.once('error', onError);
        server.once('listening', onListen);
        server.listen(port, host);
      });
    },
  };
}

export async function startRemoteRelayServer(opts = {}) {
  return createRemoteRelayServer(opts).listen(opts);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(process.env.PORT || process.env.DECK_REMOTE_RELAY_PORT || 8787);
  const host = process.env.HOST || process.env.DECK_REMOTE_RELAY_HOST || '0.0.0.0';
  const relay = await startRemoteRelayServer({ port, host });
  console.log(`[remote-relay] ${relay.urls.join(' ')}`);
}
