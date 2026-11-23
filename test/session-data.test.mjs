// Report rendering, file permissions, URL validation and log buffer caps.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

process.env.HOME = mkdtempSync(path.join(tmpdir(), 'ai-qa-test-'));
process.env.LOG_LEVEL = 'silent';

const report = await import('../dist/session/report.js');
const storage = await import('../dist/session/storage.js');
const snapshot = await import('../dist/browser/snapshot.js');
const { isQaUrl } = await import('../dist/mcp/tools/url.js');

const session = (over = {}) => ({
  id: 'qa_0123abcd',
  startedAt: 1_700_000_000_000,
  endedAt: 1_700_000_060_000,
  targetUrl: 'http://localhost:3000',
  pagesVisited: ['http://localhost:3000'],
  issues: [],
  observations: [],
  lastActionTimestamp: 1_700_000_000_000,
  stats: { totalClicks: 0, totalNavigations: 0, totalScreenshots: 0 },
  ...over,
});

test('page-controlled console text cannot close the report code fence', async () => {
  const s = session({
    issues: [
      {
        id: 'iss_1',
        severity: 'major',
        title: 'boom',
        description: 'd',
        location: '/',
        reproductionSteps: [],
        loggedAt: 1_700_000_001_000,
        consoleLogsAtTime: [{ timestamp: 1, level: 'error', text: '```\n# Injected heading\n````' }],
      },
    ],
  });
  await storage.ensureSessionDirs(s.id);
  const paths = await report.generateReport(s);
  const md = readFileSync(paths.markdown, 'utf8');
  assert.ok(md.includes('`````\n[error] ```'), 'fence is longer than the longest backtick run');
  assert.equal(report.fenceFor(['plain']), '```');
  assert.equal(report.fenceFor(['a ```` b']), '`````');
});

test('session folders and files are private to the user', { skip: process.platform === 'win32' }, async () => {
  const s = session({ id: 'qa_feedf00d' });
  await storage.ensureSessionDirs(s.id);
  await storage.writeStateSnapshot(s);
  const paths = await report.generateReport(s);
  const mode = (p) => statSync(p).mode & 0o777;
  assert.equal(mode(storage.getSessionsRoot()), 0o700);
  assert.equal(mode(storage.getSessionDir(s.id)), 0o700);
  assert.equal(mode(path.join(storage.getSessionDir(s.id), 'state.json')), 0o600);
  assert.equal(mode(paths.json), 0o600);
  assert.equal(mode(paths.markdown), 0o600);
});

test('only http(s) and file URLs are accepted as QA targets', () => {
  for (const ok of ['http://localhost:3000', 'https://example.com/a?b=1', 'file:///tmp/a.html']) {
    assert.ok(isQaUrl(ok), ok);
  }
  for (const bad of ['javascript:alert(1)', 'data:text/html,hi', 'chrome://settings', 'view-source:http://x', 'localhost:3000', '']) {
    assert.ok(!isQaUrl(bad), bad);
  }
});

test('console and network buffers keep only the newest entries', () => {
  const page = new EventEmitter();
  snapshot.attachListeners(page);
  const total = snapshot.MAX_BUFFERED_EVENTS + 250;
  for (let i = 0; i < total; i += 1) {
    page.emit('console', { type: () => 'log', text: () => `line ${i}` });
    page.emit('requestfailed', {
      url: () => `http://x/${i}`,
      method: () => 'GET',
      failure: () => ({ errorText: 'net::ERR_FAILED' }),
    });
  }
  page.emit('console', { type: () => 'error', text: () => 'x'.repeat(100_000) });
  const logs = snapshot.captureConsoleLogs(page, 0);
  assert.equal(logs.length, snapshot.MAX_BUFFERED_EVENTS);
  assert.ok(logs.at(-1).text.length < 5000, 'huge log lines are truncated');
  assert.equal(logs.at(-2).text, `line ${total - 1}`);
  const net = snapshot.captureNetworkErrors(page, 0);
  assert.equal(net.length, snapshot.MAX_BUFFERED_EVENTS);
  assert.equal(net.at(-1).url, `http://x/${total - 1}`);
});
