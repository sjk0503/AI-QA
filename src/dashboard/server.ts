import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { secureHeaders } from 'hono/secure-headers';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as session from '../session/manager.js';
import * as storage from '../session/storage.js';
import {
  isAllowedFetchSite,
  isAllowedHost,
  isAllowedOrigin,
  isValidScreenshotFile,
  isValidSessionId,
} from './security.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Built layout: dist/dashboard/server.js  →  dist/dashboard-ui/index.html
// Use the file's URL (ESM-stable) instead of process.cwd() which depends on
// where the user invokes `node dist/index.js` from.
const UI_DIST = path.resolve(__dirname, '../dashboard-ui');

export type DashboardAppOptions = {
  /** The port the dashboard ended up on (known only after listen). */
  getPort: () => number;
};

export function createDashboardApp({ getPort }: DashboardAppOptions): Hono {
  const app = new Hono();

  // Refuse DNS-rebinding hosts and other sites' pages before anything else runs.
  app.use('*', async (c, next) => {
    if (!isAllowedHost(c.req.header('host'))) {
      return c.text('Forbidden: unexpected Host header', 403);
    }
    if (!isAllowedOrigin(c.req.header('origin'), getPort())) {
      return c.text('Forbidden: cross-origin request', 403);
    }
    if (c.req.path.startsWith('/api/') && !isAllowedFetchSite(c.req.header('sec-fetch-site'))) {
      return c.text('Forbidden: cross-site request', 403);
    }
    return next();
  });

  app.use(
    '*',
    secureHeaders({
      contentSecurityPolicy: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", 'data:'],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'none'"],
        frameAncestors: ["'none'"],
      },
    }),
  );

  app.use('/api/*', async (c, next) => {
    await next();
    c.header('Cache-Control', 'no-store');
  });

  app.get('/api/health', (c) => c.json({ status: 'ok', uiBuilt: existsSync(UI_DIST) }));

  app.get('/api/session/current', (c) => {
    return c.json(session.getActiveSession());
  });

  app.get('/api/session/:id/report', async (c) => {
    const id = c.req.param('id');
    if (!isValidSessionId(id)) return c.json({ error: 'invalid session id' }, 400);
    const reportPath = path.join(storage.getSessionDir(id), 'report.json');
    if (!existsSync(reportPath)) return c.json({ error: 'report not found' }, 404);
    const data = await readFile(reportPath, 'utf8');
    return c.body(data, 200, { 'content-type': 'application/json; charset=utf-8' });
  });

  app.get('/api/session/:id/report.md', async (c) => {
    const id = c.req.param('id');
    if (!isValidSessionId(id)) return c.json({ error: 'invalid session id' }, 400);
    const mdPath = path.join(storage.getSessionDir(id), 'report.md');
    if (!existsSync(mdPath)) return c.json({ error: 'report not found' }, 404);
    const data = await readFile(mdPath, 'utf8');
    return c.body(data, 200, { 'content-type': 'text/markdown; charset=utf-8' });
  });

  app.get('/api/screenshots/:sessionId/:filename', async (c) => {
    const sessionId = c.req.param('sessionId');
    const filename = c.req.param('filename');
    if (!isValidSessionId(sessionId) || !isValidScreenshotFile(filename)) {
      return c.json({ error: 'invalid screenshot path' }, 400);
    }
    const file = path.join(storage.getScreenshotsDir(sessionId), filename);
    if (!existsSync(file)) return c.json({ error: 'not found' }, 404);
    const data = await readFile(file);
    const ext = path.extname(filename).toLowerCase();
    const ct = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : 'image/png';
    return c.body(data, 200, { 'content-type': ct });
  });

  app.all('/api/*', (c) => c.json({ error: 'not found' }, 404));

  app.use('/*', serveStatic({ root: UI_DIST }));
  app.get('*', serveStatic({ root: UI_DIST, path: 'index.html' }));

  return app;
}

export { UI_DIST };
