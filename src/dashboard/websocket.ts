import type { ServerType } from '@hono/node-server';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import { logger } from '../logger.js';
import { onAny } from '../session/events.js';
import * as session from '../session/manager.js';
import { isAllowedHost, isAllowedOrigin } from './security.js';

const WS_PATH = '/ws';
const WS_OPEN = 1;
// The dashboard never sends anything; keep inbound frames tiny.
const MAX_INBOUND_BYTES = 1024;
// Skip live-preview frames for a client that is this far behind, instead of
// queueing screenshots in memory without bound.
const MAX_BUFFERED_BYTES = 8 * 1024 * 1024;

const reject = (socket: Duplex, status: number, reason: string): void => {
  try {
    socket.write(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  } catch {
    // socket already gone
  }
  socket.destroy();
};

const pathnameOf = (req: IncomingMessage): string => {
  try {
    return new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
  } catch {
    return '';
  }
};

export function attachWebSocket(httpServer: ServerType, getPort: () => number): WebSocketServer {
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_INBOUND_BYTES });

  httpServer.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    if (pathnameOf(req) !== WS_PATH) {
      reject(socket, 404, 'Not Found');
      return;
    }
    if (!isAllowedHost(req.headers.host) || !isAllowedOrigin(req.headers.origin, getPort())) {
      logger.warn(
        { origin: req.headers.origin, host: req.headers.host },
        'refused dashboard ws connection from another origin',
      );
      reject(socket, 403, 'Forbidden');
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });

  wss.on('connection', (ws: WebSocket) => {
    logger.info({ clients: wss.clients.size }, 'dashboard ws connected');
    try {
      const snap = {
        type: 'session:snapshot',
        payload: { session: session.getActiveSession() },
      };
      ws.send(JSON.stringify(snap));
    } catch (err) {
      logger.warn({ err }, 'failed to send initial ws snapshot');
    }

    ws.on('close', () => {
      logger.info({ clients: wss.clients.size }, 'dashboard ws disconnected');
    });
    ws.on('error', (err) => logger.warn({ err }, 'dashboard ws client error'));
  });

  const unsubscribe = onAny((event) => {
    if (wss.clients.size === 0) return;
    const payload = JSON.stringify(event);
    const droppable = event.type === 'preview:frame';
    for (const client of wss.clients) {
      if (client.readyState !== WS_OPEN) continue;
      if (droppable && client.bufferedAmount > MAX_BUFFERED_BYTES) continue;
      try {
        client.send(payload);
      } catch (err) {
        logger.warn({ err }, 'ws send failed');
      }
    }
  });
  wss.on('close', unsubscribe);

  return wss;
}
