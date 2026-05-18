import type { ServerType } from '@hono/node-server';
import { WebSocketServer, type WebSocket } from 'ws';
import { logger } from '../logger.js';
import { onAny } from '../session/events.js';
import * as session from '../session/manager.js';

const WS_PATH = '/ws';
const WS_OPEN = 1;

export function attachWebSocket(httpServer: ServerType): WebSocketServer {
  const wss = new WebSocketServer({ noServer: true });

  httpServer.on('upgrade', (req, socket, head) => {
    if (req.url !== WS_PATH) {
      socket.destroy();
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

  onAny((event) => {
    const payload = JSON.stringify(event);
    for (const client of wss.clients) {
      if (client.readyState === WS_OPEN) {
        try {
          client.send(payload);
        } catch (err) {
          logger.warn({ err }, 'ws send failed');
        }
      }
    }
  });

  return wss;
}
