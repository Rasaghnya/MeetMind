import type { Server as HttpServer, IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, WebSocket } from 'ws';
import { db } from './db.ts';
import { hashSessionToken, parseCookieHeader, SESSION_COOKIE_NAME, verifyOriginMatchesHost } from './auth.ts';

export type RealtimeEventType =
  | 'auth:ok'
  | 'auth:error'
  | 'transcription:started'
  | 'transcription:processing'
  | 'transcription:completed'
  | 'transcription:error'
  | 'analysis:started'
  | 'analysis:parsing'
  | 'analysis:groq_running'
  | 'analysis:validating'
  | 'analysis:linking_evidence'
  | 'analysis:persisting'
  | 'analysis:completed'
  | 'analysis:error'
  | 'evaluation:started'
  | 'evaluation:groq_running'
  | 'evaluation:scoring'
  | 'evaluation:completed'
  | 'evaluation:error'
  | 'calendar:synced'
  | 'pong';

export interface RealtimeEventPayload {
  type: RealtimeEventType;
  job_id?: string;
  meeting_id?: number;
  dataset_id?: number;
  message?: string;
  progress?: number;
  meta?: Record<string, unknown>;
  timestamp: string;
}

interface AuthedSocket extends WebSocket {
  userId?: number;
  isAlive?: boolean;
  authTimer?: ReturnType<typeof setTimeout>;
}

const WS_PATH = '/ws/analysis';
const userSockets = new Map<number, Set<AuthedSocket>>();
let wss: WebSocketServer | null = null;

function registerSocket(userId: number, ws: AuthedSocket): void {
  ws.userId = userId;
  let set = userSockets.get(userId);
  if (!set) {
    set = new Set();
    userSockets.set(userId, set);
  }
  set.add(ws);
}

function unregisterSocket(ws: AuthedSocket): void {
  if (ws.authTimer) {
    clearTimeout(ws.authTimer);
    ws.authTimer = undefined;
  }
  if (ws.userId !== undefined) {
    const set = userSockets.get(ws.userId);
    if (set) {
      set.delete(ws);
      if (set.size === 0) {
        userSockets.delete(ws.userId);
      }
    }
    ws.userId = undefined;
  }
}

function verifyTokenForSocket(rawToken: string): number | null {
  const token = rawToken.trim();
  if (!token || token.length < 16) return null;
  const tokenHash = hashSessionToken(token);
  const nowIso = new Date().toISOString();
  const row = db
    .prepare('SELECT user_id, expires_at FROM sessions WHERE token_hash = ?')
    .get(tokenHash);
  if (!row || String(row.expires_at) <= nowIso) {
    return null;
  }
  return Number(row.user_id);
}

export function initWebSocketServer(httpServer: HttpServer): void {
  if (wss) return;
  wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });

  httpServer.on('upgrade', (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    try {
      const host = request.headers.host || 'localhost';
      const parsed = new URL(request.url || '/', `http://${host}`);
      if (parsed.pathname !== WS_PATH) {
        // Leave other upgrade paths untouched
        return;
      }
      wss?.handleUpgrade(request, socket, head, (ws) => {
        wss?.emit('connection', ws, request);
      });
    } catch {
      socket.destroy();
    }
  });

  wss.on('connection', (rawWs: WebSocket, request: IncomingMessage) => {
    const ws = rawWs as AuthedSocket;
    ws.isAlive = true;

    // Attempt cookie-based auth on upgrade (verifying same-origin when Origin header is present)
    const cookies = parseCookieHeader(request.headers.cookie);
    const cookieToken = cookies[SESSION_COOKIE_NAME];
    const hasOrigin = Boolean(request.headers.origin);
    if (cookieToken && (!hasOrigin || verifyOriginMatchesHost(request.headers))) {
      const cookieUserId = verifyTokenForSocket(cookieToken);
      if (cookieUserId) {
        registerSocket(cookieUserId, ws);
        try {
          ws.send(JSON.stringify({ type: 'auth:ok', message: 'Connected to live status stream.', timestamp: new Date().toISOString() }));
        } catch {
          // ignore
        }
      }
    }

    // Require authentication frame within 10 seconds if not already authenticated via cookie
    if (ws.userId === undefined) {
      ws.authTimer = setTimeout(() => {
        if (ws.userId === undefined) {
          try {
            ws.send(JSON.stringify({ type: 'auth:error', message: 'Authentication timeout', timestamp: new Date().toISOString() }));
          } catch {
            // ignore
          }
          ws.close(4001, 'Auth timeout');
        }
      }, 10_000);
    }

    ws.on('pong', () => {
      ws.isAlive = true;
    });

    ws.on('message', (data) => {
      try {
        const text = typeof data === 'string' ? data : data.toString('utf8');
        const msg = JSON.parse(text) as { type?: string; token?: string };

        if (msg.type === 'ping') {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'pong', timestamp: new Date().toISOString() }));
          }
          return;
        }

        if (msg.type === 'auth') {
          if (typeof msg.token !== 'string') {
            ws.send(JSON.stringify({ type: 'auth:error', message: 'Missing token', timestamp: new Date().toISOString() }));
            ws.close(4001, 'Unauthorized');
            return;
          }
          const userId = verifyTokenForSocket(msg.token);
          if (!userId) {
            ws.send(JSON.stringify({ type: 'auth:error', message: 'Invalid or expired session', timestamp: new Date().toISOString() }));
            ws.close(4001, 'Unauthorized');
            return;
          }
          if (ws.authTimer) {
            clearTimeout(ws.authTimer);
            ws.authTimer = undefined;
          }
          unregisterSocket(ws);
          registerSocket(userId, ws);
          ws.send(JSON.stringify({ type: 'auth:ok', message: 'Connected to live status stream.', timestamp: new Date().toISOString() }));
        }
      } catch {
        // Ignore malformed frames
      }
    });

    ws.on('close', () => {
      unregisterSocket(ws);
    });

    ws.on('error', () => {
      unregisterSocket(ws);
    });
  });

  const interval = setInterval(() => {
    if (!wss) return;
    for (const client of wss.clients) {
      const ws = client as AuthedSocket;
      if (ws.isAlive === false) {
        unregisterSocket(ws);
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      try {
        ws.ping();
      } catch {
        // ignore
      }
    }
  }, 30_000);

  wss.on('close', () => {
    clearInterval(interval);
  });
}

export function emitUserEvent(userId: number, payload: Omit<RealtimeEventPayload, 'timestamp'>): void {
  const sockets = userSockets.get(userId);
  if (!sockets || sockets.size === 0) return;

  const message = JSON.stringify({
    ...payload,
    timestamp: new Date().toISOString(),
  });

  for (const ws of sockets) {
    if (ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(message);
      } catch {
        // ignore dropped send
      }
    }
  }
}
