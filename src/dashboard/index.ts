import { createAdaptorServer, type ServerType } from '@hono/node-server';
import { loadConfig } from '../config.js';
import { logger } from '../logger.js';
import { createDashboardApp } from './server.js';
import { attachWebSocket } from './websocket.js';

const HOST = '127.0.0.1';
const PORT_TRIES = 20;

export type DashboardHandle = {
  port: number;
  url: string;
  close: () => Promise<void>;
};

// Bind directly and move on when the port is taken. Probing first and binding
// later raced with other ai-qa processes starting at the same time (two agent
// sessions), and the losing process crashed on EADDRINUSE.
const listenOn = (server: ServerType, port: number): Promise<boolean> =>
  new Promise((resolve, reject) => {
    const onError = (err: NodeJS.ErrnoException): void => {
      server.off('listening', onListening);
      if (err.code === 'EADDRINUSE' || err.code === 'EACCES') resolve(false);
      else reject(err);
    };
    const onListening = (): void => {
      server.off('error', onError);
      resolve(true);
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, HOST);
  });

export async function startDashboard(
  options: { port?: number } = {},
): Promise<DashboardHandle> {
  const config = loadConfig();
  const start = options.port ?? config.dashboardPort;

  let port = 0;
  const app = createDashboardApp({ getPort: () => port });
  const server = createAdaptorServer({ fetch: app.fetch });

  for (let i = 0; i < PORT_TRIES && start + i <= 65535; i += 1) {
    if (await listenOn(server, start + i)) {
      port = start + i;
      break;
    }
  }
  if (!port) {
    throw new Error(`no free port in range ${start}..${Math.min(start + PORT_TRIES - 1, 65535)}`);
  }

  const wss = attachWebSocket(server, () => port);

  const url = `http://localhost:${port}`;
  logger.info({ port, url }, 'dashboard listening');

  return {
    port,
    url,
    close: async () => {
      for (const c of wss.clients) {
        try {
          c.close();
        } catch {}
      }
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      await new Promise<void>((resolve) => server.close(() => resolve()));
      logger.info('dashboard closed');
    },
  };
}
