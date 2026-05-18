import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as session from '../session/manager.js';
import * as storage from '../session/storage.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Built layout: dist/dashboard/server.js  →  dist/dashboard-ui/index.html
// Use the file's URL (ESM-stable) instead of process.cwd() which depends on
// where the user invokes `node dist/index.js` from.
const UI_DIST = path.resolve(__dirname, '../dashboard-ui');

export function createDashboardApp(): Hono {
  const app = new Hono();

  app.get('/api/health', (c) => c.json({ status: 'ok', uiDist: UI_DIST, uiBuilt: existsSync(UI_DIST) }));

  app.get('/api/session/current', (c) => {
    return c.json(session.getActiveSession());
  });

  app.get('/api/session/:id/report', async (c) => {
    const id = c.req.param('id');
    const reportPath = path.join(storage.getSessionDir(id), 'report.json');
    if (!existsSync(reportPath)) return c.json({ error: 'report not found' }, 404);
    const data = await readFile(reportPath, 'utf8');
    return c.body(data, 200, { 'content-type': 'application/json' });
  });

  app.get('/api/session/:id/report.md', async (c) => {
    const id = c.req.param('id');
    const mdPath = path.join(storage.getSessionDir(id), 'report.md');
    if (!existsSync(mdPath)) return c.json({ error: 'report not found' }, 404);
    const data = await readFile(mdPath, 'utf8');
    return c.body(data, 200, { 'content-type': 'text/markdown; charset=utf-8' });
  });

  app.get('/api/screenshots/:sessionId/:filename', async (c) => {
    const sessionId = c.req.param('sessionId');
    const filename = c.req.param('filename');
    if (filename.includes('..') || filename.includes('/')) {
      return c.json({ error: 'invalid filename' }, 400);
    }
    const file = path.join(storage.getScreenshotsDir(sessionId), filename);
    if (!existsSync(file)) return c.json({ error: 'not found' }, 404);
    const data = await readFile(file);
    const ext = path.extname(filename).toLowerCase();
    const ct = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : 'image/png';
    return c.body(data, 200, { 'content-type': ct });
  });

  app.use('/*', serveStatic({ root: UI_DIST }));
  app.get('*', serveStatic({ root: UI_DIST, path: 'index.html' }));

  return app;
}

export { UI_DIST };
