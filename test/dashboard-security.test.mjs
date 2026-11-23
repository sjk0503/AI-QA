// Dashboard access control: Host / Origin / Sec-Fetch-Site checks and id validation.
// Runs against the compiled server in dist/ (npm test builds it first).
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { WebSocket } from 'ws';

process.env.HOME = mkdtempSync(path.join(tmpdir(), 'ai-qa-test-'));
process.env.LOG_LEVEL = 'silent';

const { createDashboardApp } = await import('../dist/dashboard/server.js');
const { startDashboard } = await import('../dist/dashboard/index.js');
const security = await import('../dist/dashboard/security.js');

const PORT = 7999;
const app = createDashboardApp({ getPort: () => PORT });
const get = (url, headers = {}) =>
  app.request(url, { headers: { host: `127.0.0.1:${PORT}`, ...headers } });

test('Host header must be a loopback name (blocks DNS rebinding)', async () => {
  assert.equal((await get('/api/health')).status, 200);
  assert.equal((await get('/api/health', { host: `localhost:${PORT}` })).status, 200);
  assert.equal((await get('/api/health', { host: `[::1]:${PORT}` })).status, 200);
  assert.equal((await get('/api/health', { host: `evil.example:${PORT}` })).status, 403);
  assert.equal((await get('/api/health', { host: '127.0.0.1.evil.example' })).status, 403);
  assert.equal((await get('/', { host: `attacker.test:${PORT}` })).status, 403);
});

test('requests from other origins and cross-site fetches are refused', async () => {
  assert.equal((await get('/api/session/current', { origin: 'https://evil.example' })).status, 403);
  // The app under test on another localhost port is a different origin too.
  assert.equal((await get('/api/session/current', { origin: 'http://localhost:3000' })).status, 403);
  assert.equal((await get('/api/session/current', { origin: `http://localhost:${PORT}` })).status, 200);
  assert.equal((await get('/api/session/current', { 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.equal((await get('/api/session/current', { 'sec-fetch-site': 'same-site' })).status, 403);
  assert.equal((await get('/api/session/current', { 'sec-fetch-site': 'same-origin' })).status, 200);
});

test('session ids and screenshot names are validated (no path traversal)', async () => {
  for (const url of [
    '/api/session/..%2F..%2F..%2Fetc/report',
    '/api/session/..%2F..%2F..%2Fetc/report.md',
    '/api/session/qa_1234/report',
    '/api/screenshots/..%2F..%2F.ssh/1729389234123.png',
    '/api/screenshots/qa_deadbeef/..%2F..%2Fstate.json',
    '/api/screenshots/qa_deadbeef/id_rsa',
  ]) {
    assert.equal((await get(url)).status, 400, url);
  }
  assert.equal((await get('/api/session/qa_deadbeef/report')).status, 404);
  assert.equal((await get('/api/screenshots/qa_deadbeef/1729389234123-a1b2c3.png')).status, 404);
  assert.equal((await get('/api/nope')).status, 404);
});

test('responses carry security headers', async () => {
  const res = await get('/api/health');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.match(res.headers.get('content-security-policy') ?? '', /frame-ancestors 'none'/);
  const body = await res.json();
  assert.equal(body.uiDist, undefined, 'health must not leak local paths');
});

test('isValidScreenshotFile accepts old and new names only', () => {
  assert.ok(security.isValidScreenshotFile('1729389234123.png'));
  assert.ok(security.isValidScreenshotFile('1729389234123-0a1b2c.png'));
  assert.ok(!security.isValidScreenshotFile('state.json'));
  assert.ok(!security.isValidScreenshotFile('../1729389234123.png'));
});

const openWs = (url, headers) =>
  new Promise((resolve) => {
    const ws = new WebSocket(url, { headers });
    ws.once('message', (data) => {
      ws.close();
      resolve({ ok: true, first: JSON.parse(String(data)) });
    });
    ws.once('unexpected-response', (_req, res) => resolve({ ok: false, status: res.statusCode }));
    ws.once('error', (err) => resolve({ ok: false, error: err.message }));
  });

test('WebSocket refuses other origins (cross-site WebSocket hijacking)', async (t) => {
  const dash = await startDashboard({ port: 18_000 + Math.floor(Math.random() * 1000) });
  t.after(() => dash.close());
  const url = `ws://127.0.0.1:${dash.port}/ws`;

  const evil = await openWs(url, { origin: 'https://evil.example' });
  assert.deepEqual(evil, { ok: false, status: 403 });

  const otherPort = await openWs(url, { origin: 'http://localhost:3000' });
  assert.deepEqual(otherPort, { ok: false, status: 403 });

  const rebind = await openWs(url, { origin: `http://evil.example:${dash.port}`, host: `evil.example:${dash.port}` });
  assert.equal(rebind.ok, false);

  const own = await openWs(url, { origin: `http://localhost:${dash.port}` });
  assert.equal(own.ok, true);
  assert.equal(own.first.type, 'session:snapshot');

  const noOrigin = await openWs(url, {});
  assert.equal(noOrigin.ok, true, 'local non-browser clients (no Origin) still work');

  const withQuery = await openWs(`${url}?t=1`, { origin: `http://127.0.0.1:${dash.port}` });
  assert.equal(withQuery.ok, true);
});

test('dashboard moves to the next port when the first one is taken', async (t) => {
  const blocker = net.createServer();
  await new Promise((r) => blocker.listen(0, '127.0.0.1', r));
  const taken = blocker.address().port;
  t.after(() => blocker.close());
  const dash = await startDashboard({ port: taken });
  t.after(() => dash.close());
  assert.notEqual(dash.port, taken);
  assert.ok(dash.port > taken && dash.port < taken + 20);
});
