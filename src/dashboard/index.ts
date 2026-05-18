import { serve } from '@hono/node-server';
import { loadConfig } from '../config.js';
import { logger } from '../logger.js';
import { findAvailablePort } from './port.js';
import { createDashboardApp } from './server.js';
import { attachWebSocket } from './websocket.js';

export type DashboardHandle = {
  port: number;
  url: string;
  close: () => Promise<void>;
};

export async function startDashboard(
  options: { port?: number } = {},
): Promise<DashboardHandle> {
  const config = loadConfig();
  const requested = options.port ?? config.dashboardPort;
  const port = await findAvailablePort(requested);

  const app = createDashboardApp();
  const server = serve({ fetch: app.fetch, port, hostname: '127.0.0.1' });
  const wss = attachWebSocket(server);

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
