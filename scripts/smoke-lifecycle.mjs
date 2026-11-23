#!/usr/bin/env node
// Lifecycle smoke: session and browser edge cases that used to go wrong.
//   L1: start_qa_session refuses a second session while one is active
//   L2: non-web URL schemes are rejected (javascript:, chrome://)
//   L3: a failed start (target not reachable) leaves no Chromium running
//   L4: closing the QA tab ends the session and writes the report
//   L5: upload_file refuses relative paths
//   L6: when the MCP client goes away (stdin closes), ai-qa exits and closes Chromium
// Runs headed Chromium (like real use) with a CDP port so the script can close the tab.

import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';

const CDP_PORT = 9300 + Math.floor(Math.random() * 500);
const CALL_TIMEOUT = 60_000;
const results = [];
const record = (name, pass, detail = '') => results.push({ name, pass, detail });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// A throwaway HOME so sessions and config don't touch the real ~/.ai-qa.
const home = mkdtempSync(path.join(tmpdir(), 'ai-qa-life-'));
mkdirSync(path.join(home, '.ai-qa'), { recursive: true });
writeFileSync(
  path.join(home, '.ai-qa', 'config.json'),
  JSON.stringify({ browserArgs: [`--remote-debugging-port=${CDP_PORT}`], previewIntervalMs: 500 }),
);
const browsersPath =
  process.env.PLAYWRIGHT_BROWSERS_PATH ??
  (process.platform === 'darwin'
    ? path.join(homedir(), 'Library', 'Caches', 'ms-playwright')
    : process.platform === 'win32'
      ? path.join(homedir(), 'AppData', 'Local', 'ms-playwright')
      : path.join(homedir(), '.cache', 'ms-playwright'));

const target = http.createServer((_req, res) => {
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end('<!doctype html><title>target</title><button>ok</button><input type="file">');
});
await new Promise((r) => target.listen(0, '127.0.0.1', r));
const targetUrl = `http://127.0.0.1:${target.address().port}/`;

function startServer() {
  const srv = spawn(process.execPath, ['dist/index.js'], {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, HOME: home, USERPROFILE: home, PLAYWRIGHT_BROWSERS_PATH: browsersPath, LOG_LEVEL: 'warn' },
  });
  const pending = new Map();
  let id = 0;
  let buf = '';
  srv.stdout.setEncoding('utf8');
  srv.stdout.on('data', (chunk) => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      try {
        const msg = JSON.parse(line);
        pending.get(msg.id)?.(msg);
        pending.delete(msg.id);
      } catch {}
    }
  });
  srv.stderr.on('data', () => {});
  const send = (method, params) =>
    new Promise((resolve, reject) => {
      const n = ++id;
      const t = setTimeout(() => reject(new Error(`timeout: ${method}`)), CALL_TIMEOUT);
      pending.set(n, (m) => {
        clearTimeout(t);
        resolve(m);
      });
      srv.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: n, method, params }) + '\n');
    });
  const call = async (name, args = {}) => {
    const resp = await send('tools/call', { name, arguments: args });
    const text = resp.result?.content?.[0]?.text ?? '';
    let body = null;
    try {
      body = JSON.parse(text);
    } catch {
      // Input validation errors come back as plain text.
    }
    return { resp, body, text };
  };
  const init = async () => {
    await send('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'smoke-lifecycle', version: '0' },
    });
    srv.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  };
  return { srv, call, init };
}

const cdpAlive = async () => {
  try {
    const r = await fetch(`http://127.0.0.1:${CDP_PORT}/json/version`, { signal: AbortSignal.timeout(1000) });
    return r.ok;
  } catch {
    return false;
  }
};
const waitFor = async (fn, ms) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return true;
    await sleep(200);
  }
  return false;
};

const s = startServer();
try {
  await s.init();

  // L2 first: nothing is running yet.
  const js = await s.call('start_qa_session', { url: 'javascript:alert(1)' });
  const chrome = await s.call('start_qa_session', { url: 'chrome://settings' });
  record(
    'L2: non-web URL schemes are rejected',
    js.resp.result?.isError === true && chrome.resp.result?.isError === true && !(await cdpAlive()),
    `javascript:=${js.resp.result?.isError} chrome:=${chrome.resp.result?.isError}`,
  );

  // L3: nothing listens on port 9 → navigation fails → Chromium must be closed again.
  const dead = await s.call('start_qa_session', { url: 'http://127.0.0.1:9/' });
  const goneAfterFail = await waitFor(async () => !(await cdpAlive()), 10_000);
  record('L3: failed start leaves no Chromium running', dead.body?.success === false && goneAfterFail, dead.body?.error?.slice(0, 80));

  // L1
  const first = await s.call('start_qa_session', { url: targetUrl });
  const second = await s.call('start_qa_session', { url: targetUrl });
  record(
    'L1: second start_qa_session is refused while one is active',
    first.body?.success === true && second.body?.success === false && /already active/.test(second.body?.error ?? ''),
    second.body?.error,
  );

  // L5
  const rel = await s.call('upload_file', { selector: 'input[type=file]', filePath: 'package.json' });
  record('L5: upload_file refuses relative paths', rel.body?.success === false && /absolute/.test(rel.body?.error ?? ''), rel.body?.error);

  // L4: close the QA tab through CDP, as a user clicking its X would.
  const targets = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
  const tab = targets.find((t) => t.type === 'page' && t.url.startsWith(targetUrl));
  if (tab) await fetch(`http://127.0.0.1:${CDP_PORT}/json/close/${tab.id}`);
  const sessionId = first.body?.sessionId;
  const reportFile = path.join(home, '.ai-qa', 'sessions', sessionId ?? 'none', 'report.md');
  const reported = await waitFor(async () => existsSync(reportFile), 10_000);
  const browserGone = await waitFor(async () => !(await cdpAlive()), 10_000);
  const after = await s.call('observe_page');
  record(
    'L4: closing the QA tab ends the session with a report',
    Boolean(tab) && reported && browserGone && after.body?.success === false,
    `tab=${Boolean(tab)} report=${reported} chromiumClosed=${browserGone}`,
  );

  // L6: start again, then drop stdin like a crashed client.
  const again = await s.call('start_qa_session', { url: targetUrl });
  const upBefore = again.body?.success === true && (await cdpAlive());
  const exited = new Promise((r) => s.srv.once('exit', (code) => r(code)));
  s.srv.stdin.end();
  const code = await Promise.race([exited, sleep(15_000).then(() => 'timeout')]);
  const chromiumGone = await waitFor(async () => !(await cdpAlive()), 5_000);
  record('L6: stdin close → ai-qa exits and Chromium closes', upBefore && code === 0 && chromiumGone, `exit=${code} chromiumClosed=${chromiumGone}`);
} catch (err) {
  record('lifecycle smoke crashed', false, err instanceof Error ? err.message : String(err));
} finally {
  if (s.srv.exitCode === null) s.srv.kill('SIGTERM');
  target.close();
}

let failed = 0;
for (const r of results) {
  if (!r.pass) failed += 1;
  console.log(`  [${r.pass ? '\x1b[32mPASS' : '\x1b[31mFAIL'}\x1b[0m] ${r.name}${r.detail ? `\n         \x1b[2m${r.detail}\x1b[0m` : ''}`);
}
process.exit(failed ? 1 : 0);
