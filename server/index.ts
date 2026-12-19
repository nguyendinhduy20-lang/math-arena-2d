import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { WebSocket, WebSocketServer } from 'ws';
import { RoomManager } from './RoomManager';
import type { ClientTransport } from './transport';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
// Works cleanly from server/index.ts (dev), dist-server/index.mjs (bundled), or dist-server/server/index.js
const PROJECT_ROOT = fs.existsSync(path.resolve(__dirname, '../dist/index.html'))
  ? path.resolve(__dirname, '..')
  : path.resolve(__dirname, '../..');
const DIST_DIR = path.join(PROJECT_ROOT, 'dist');

const PORT = Number(process.env.PORT || 8080);
// On Cloud Run (K_SERVICE), bind strictly to 0.0.0.0; locally use dual-stack '::'
// so IPv4 and IPv6 localhost both work cleanly.
const HOST = process.env.K_SERVICE ? '0.0.0.0' : (process.env.HOST || '::');
const GZIP_CACHE = new Map<string, Buffer>();

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
};

interface HttpClientSession {
  id: string;
  open: boolean;
  lastSeenAt: number;
  queue: string[];
  sseRes: http.ServerResponse | null;
  sseKeepalive: ReturnType<typeof setInterval> | null;
  transport: ClientTransport;
}

function readRequestBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > 64 * 1024) {
        req.destroy();
        reject(new Error('Payload too large'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

export interface GameServerOptions {
  reconnectGraceMs?: number;
}

export function createGameServer(options: GameServerOptions = {}) {
  const roomManager = new RoomManager({ reconnectGraceMs: options.reconnectGraceMs });
  const httpSessions = new Map<string, HttpClientSession>();

  const createHttpSession = (): HttpClientSession => {
    const id = crypto.randomBytes(8).toString('hex');
    const session: HttpClientSession = {
      id,
      open: true,
      lastSeenAt: Date.now(),
      queue: [],
      sseRes: null,
      sseKeepalive: null,
      transport: {
        id: `http_${id}`,
        get isOpen() {
          return session.open;
        },
        send(data: string) {
          if (!session.open) return;
          if (session.sseRes && !session.sseRes.writableEnded && !session.sseRes.destroyed) {
            try {
              session.sseRes.write(`data: ${data}\n\n`);
              return;
            } catch {
              // Fall back to queue if SSE pipe broke
              session.sseRes = null;
            }
          }
          // Bounded queue: drop oldest STATE_SNAPSHOT first if congested, never drop critical events!
          if (session.queue.length >= 60) {
            const snapIdx = session.queue.findIndex((m) => m.includes('"STATE_SNAPSHOT"'));
            if (snapIdx >= 0) session.queue.splice(snapIdx, 1);
            else session.queue.shift();
          }
          session.queue.push(data);
        },
      },
    };
    httpSessions.set(id, session);
    return session;
  };

  const destroyHttpSession = (session: HttpClientSession, immediate = false): void => {
    if (!session.open) return;
    session.open = false;
    if (session.sseKeepalive) {
      clearInterval(session.sseKeepalive);
      session.sseKeepalive = null;
    }
    if (session.sseRes && !session.sseRes.writableEnded) {
      try {
        session.sseRes.end();
      } catch {
        // ignore
      }
    }
    session.sseRes = null;
    httpSessions.delete(session.id);
    roomManager.handleDisconnect(session.transport, immediate);
  };

  // Reap stale HTTP fallback sessions after 18s without activity
  const reaperTimer = setInterval(() => {
    const now = Date.now();
    for (const s of [...httpSessions.values()]) {
      const hasLiveSse = Boolean(s.sseRes && !s.sseRes.writableEnded && !s.sseRes.destroyed);
      if (!hasLiveSse && now - s.lastSeenAt > 18000) {
        destroyHttpSession(s);
      }
    }
  }, 5000);

  const server = http.createServer(async (req, res) => {
    const reqStart = Date.now();
    let reqUrl: URL;
    let pathname = '/';
    try {
      reqUrl = new URL(req.url || '/', 'http://localhost');
      pathname = decodeURIComponent(reqUrl.pathname);
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Bad Request');
      return;
    }

    if (pathname !== '/api/poll') {
      res.on('finish', () => {
        console.log(
          `[HTTP] ${req.method || 'GET'} ${pathname} -> ${res.statusCode} (${Date.now() - reqStart}ms)`
        );
      });
    }

    try {

    const corsHeaders: Record<string, string> = req.headers.origin
      ? {
          'Access-Control-Allow-Origin': req.headers.origin,
          'Access-Control-Allow-Credentials': 'true',
          Vary: 'Origin',
        }
      : { 'Access-Control-Allow-Origin': '*' };

    const apiMatch = pathname.match(/\/api\/(health|session|stream|poll|send|disconnect)$/);
    const apiRoute = apiMatch ? `/api/${apiMatch[1]}` : '';

    // CORS preflight support
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        ...corsHeaders,
        'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
      });
      res.end();
      return;
    }

    // 1. Health & live room stats endpoint
    if (apiRoute === '/api/health') {
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        ...corsHeaders,
      });
      res.end(
        JSON.stringify({
          ok: true,
          ...roomManager.stats,
          transports: ['ws', 'sse', 'poll'],
        })
      );
      return;
    }

    // 2. HTTP Transport Fallback: Create session (for proxies that block WebSocket Upgrade)
    if (apiRoute === '/api/session' && req.method === 'POST') {
      const session = createHttpSession();
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        ...corsHeaders,
      });
      res.end(JSON.stringify({ ok: true, cid: session.id }));
      return;
    }

    // 3. HTTP SSE Stream (/api/stream?cid=...)
    if (apiRoute === '/api/stream' && req.method === 'GET') {
      const cid = reqUrl.searchParams.get('cid') || '';
      const session = httpSessions.get(cid);
      if (!session || !session.open) {
        res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8', ...corsHeaders });
        res.end(JSON.stringify({ ok: false, error: 'SESSION_NOT_FOUND' }));
        return;
      }

      session.lastSeenAt = Date.now();
      if (session.sseKeepalive) {
        clearInterval(session.sseKeepalive);
        session.sseKeepalive = null;
      }
      if (session.sseRes && !session.sseRes.writableEnded) {
        try {
          session.sseRes.end();
        } catch {
          // ignore
        }
      }

      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
        ...corsHeaders,
      });
      res.flushHeaders?.();
      res.write(`event: ready\ndata: ${JSON.stringify({ cid })}\n\n`);

      session.sseRes = res;
      while (session.queue.length > 0) {
        const queued = session.queue.shift()!;
        res.write(`data: ${queued}\n\n`);
      }

      session.sseKeepalive = setInterval(() => {
        if (!res.writableEnded && !res.destroyed) {
          res.write(': keepalive\n\n');
          session.lastSeenAt = Date.now();
        }
      }, 15000);

      req.on('close', () => {
        if (session.sseRes === res) {
          session.sseRes = null;
          if (session.sseKeepalive) {
            clearInterval(session.sseKeepalive);
            session.sseKeepalive = null;
          }
          session.lastSeenAt = Date.now();
        }
      });
      return;
    }

    // 4. HTTP JSON Poll (/api/poll?cid=...) — works even behind strict buffering HTTP proxies!
    if (apiRoute === '/api/poll' && req.method === 'GET') {
      const cid = reqUrl.searchParams.get('cid') || '';
      const session = httpSessions.get(cid);
      if (!session || !session.open) {
        res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8', ...corsHeaders });
        res.end(JSON.stringify({ ok: false, error: 'SESSION_NOT_FOUND' }));
        return;
      }
      session.lastSeenAt = Date.now();
      const messages = session.queue.splice(0, session.queue.length);
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        ...corsHeaders,
      });
      res.end(JSON.stringify({ ok: true, messages }));
      return;
    }

    // 5. HTTP Send (/api/send?cid=...) — processes ClientMessage & piggybacks queued replies
    if (apiRoute === '/api/send' && req.method === 'POST') {
      const cid = reqUrl.searchParams.get('cid') || '';
      const session = httpSessions.get(cid);
      if (!session || !session.open) {
        res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8', ...corsHeaders });
        res.end(JSON.stringify({ ok: false, error: 'SESSION_NOT_FOUND' }));
        return;
      }

      try {
        const raw = await readRequestBody(req);
        session.lastSeenAt = Date.now();
        try {
          const parsed = JSON.parse(raw) as { type?: string; lastRttMs?: number };
          if (parsed.type === 'PING' && typeof parsed.lastRttMs === 'number') {
            roomManager.recordClientRtt(session.transport, parsed.lastRttMs);
          }
        } catch {
          // Handled cleanly in roomManager
        }
        roomManager.handleMessage(session.transport, raw);

        // If running in Poll mode (no active SSE stream), piggyback any queued replies immediately!
        const piggyback =
          session.sseRes === null ? session.queue.splice(0, session.queue.length) : [];
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          ...corsHeaders,
        });
        res.end(JSON.stringify({ ok: true, messages: piggyback }));
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8', ...corsHeaders });
        res.end(JSON.stringify({ ok: false }));
      }
      return;
    }

    // 6. HTTP Clean Disconnect (/api/disconnect?cid=...)
    if (apiRoute === '/api/disconnect' && req.method === 'POST') {
      const cid = reqUrl.searchParams.get('cid') || '';
      const session = httpSessions.get(cid);
      if (session) {
        destroyHttpSession(session, true);
      }
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        ...corsHeaders,
      });
      res.end(JSON.stringify({ ok: true }));
      return;
    }

    // 7. Serve static production build from dist/ (with HEAD, Content-Length & gzip support)
    const relPath = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const safeTarget = path.resolve(DIST_DIR, relPath);
    if (!safeTarget.startsWith(DIST_DIR)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }

    let filePath = safeTarget;
    if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      const hasFileExt = path.extname(relPath).length > 0 || relPath.startsWith('assets/');
      if (hasFileExt) {
        res.writeHead(404, {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'no-store',
          'Access-Control-Allow-Origin': '*',
        });
        res.end('Not Found');
        return;
      }
      filePath = path.join(DIST_DIR, 'index.html');
    }

    if (!fs.existsSync(filePath)) {
      res.writeHead(404);
      res.end('Run "npm run build" first to generate dist/.');
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const mime = MIME_TYPES[ext] || 'application/octet-stream';
    const cacheHeader =
      ext === '.html' || relPath === 'sw.js' ? 'no-cache, no-store, must-revalidate' : 'public, max-age=3600';
    const compressible = ext === '.html' || ext === '.js' || ext === '.css' || ext === '.json' || ext === '.svg';
    const acceptEnc = String(req.headers['accept-encoding'] || '');
    const stat = fs.statSync(filePath);

    if (compressible && acceptEnc.includes('gzip')) {
      const cacheKey = `${filePath}:${stat.mtimeMs}:${stat.size}`;
      let gzBuf = GZIP_CACHE.get(cacheKey);
      if (!gzBuf) {
        gzBuf = zlib.gzipSync(fs.readFileSync(filePath), { level: 6 });
        GZIP_CACHE.set(cacheKey, gzBuf);
      }
      res.writeHead(200, {
        'Content-Type': mime,
        'Content-Encoding': 'gzip',
        'Content-Length': String(gzBuf.length),
        'Cache-Control': cacheHeader,
        'Access-Control-Allow-Origin': '*',
        Vary: 'Accept-Encoding',
      });
      if (req.method === 'HEAD') {
        res.end();
      } else {
        res.end(gzBuf);
      }
      return;
    }

    const rangeHeader = req.headers.range;
    if (rangeHeader && typeof rangeHeader === 'string' && rangeHeader.startsWith('bytes=')) {
      const [rawStart, rawEnd] = rangeHeader.slice('bytes='.length).split('-');
      const start = rawStart ? Number.parseInt(rawStart, 10) : 0;
      const end = rawEnd ? Math.min(stat.size - 1, Number.parseInt(rawEnd, 10)) : stat.size - 1;
      if (Number.isNaN(start) || Number.isNaN(end) || start < 0 || start > end || start >= stat.size) {
        res.writeHead(416, {
          'Content-Range': `bytes */${stat.size}`,
          'Access-Control-Allow-Origin': '*',
        });
        res.end();
        return;
      }
      const chunkSize = end - start + 1;
      res.writeHead(206, {
        'Content-Type': mime,
        'Content-Range': `bytes ${start}-${end}/${stat.size}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': String(chunkSize),
        'Cache-Control': cacheHeader,
        'Access-Control-Allow-Origin': '*',
      });
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      fs.createReadStream(filePath, { start, end }).pipe(res);
      return;
    }

    res.writeHead(200, {
      'Content-Type': mime,
      'Accept-Ranges': 'bytes',
      'Content-Length': String(stat.size),
      'Cache-Control': cacheHeader,
      'Access-Control-Allow-Origin': '*',
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    fs.createReadStream(filePath).pipe(res);
    } catch (err) {
      console.error('[HTTP ERROR]', pathname, err);
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Internal Server Error');
      } else if (!res.writableEnded) {
        res.end();
      }
    }
  });

  // Native WebSocket Endpoint (/ws or <subpath>/ws)
  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (req, socket, head) => {
    let wsPath = '';
    try {
      wsPath = new URL(req.url || '/', 'http://localhost').pathname;
    } catch {
      socket.destroy();
      return;
    }
    if (wsPath === '/ws' || wsPath.endsWith('/ws')) {
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req);
      });
    } else {
      socket.destroy();
    }
  });

  // Protocol-level WebSocket ping keepalive every 20s to prevent mobile NAT / carrier / proxy silent timeouts
  const wsKeepaliveTimer = setInterval(() => {
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        try {
          client.ping();
        } catch {
          // ignore
        }
      }
    }
  }, 20_000);

  server.on('close', () => {
    clearInterval(reaperTimer);
    clearInterval(wsKeepaliveTimer);
    for (const s of [...httpSessions.values()]) {
      destroyHttpSession(s, true);
    }
    roomManager.destroyAll();
  });

  wss.on('connection', (ws) => {
    const wsId = `ws_${crypto.randomBytes(6).toString('hex')}`;
    const transport: ClientTransport = {
      id: wsId,
      get isOpen() {
        return ws.readyState === WebSocket.OPEN;
      },
      send(data: string) {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(data);
        }
      },
    };

    ws.on('message', (data) => {
      const raw = typeof data === 'string' ? data : data.toString('utf8');
      try {
        const parsed = JSON.parse(raw) as { type?: string; lastRttMs?: number };
        if (parsed.type === 'PING' && typeof parsed.lastRttMs === 'number') {
          roomManager.recordClientRtt(transport, parsed.lastRttMs);
        }
      } catch {
        // Handled cleanly in roomManager
      }
      roomManager.handleMessage(transport, raw);
    });

    ws.on('close', () => {
      roomManager.handleDisconnect(transport, false);
    });

    ws.on('error', () => {
      roomManager.handleDisconnect(transport, false);
    });
  });

  return { server, wss, roomManager };
}

// Start server directly when executed as main module
const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(__filename);

if (isMain) {
  const { server } = createGameServer();
  server.listen(PORT, HOST, () => {
    console.log(
      `[MATH-ARENA SERVER] HTTP + WebSocket (/ws) + SSE/Poll (/api/*) listening on http://${HOST}:${PORT}`
    );
  });
}
