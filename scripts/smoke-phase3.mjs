#!/usr/bin/env node
// Phase 3 smoke test: verifies
//   D1: dashboard HTTP server responds on /api/health + serves / (index.html)
//   D2: WebSocket /ws accepts connections and sends session:snapshot on connect
//   D3: driving MCP with start_qa_session → observe_page → end_qa_session
//       produces the expected event stream on the WebSocket (session:started,
//       action:executing/completed, preview:frame, session:ended)

import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { WebSocket } from 'ws';

const CALL_TIMEOUT = 60_000;
const EVENT_WAIT = 15_000;

const colors = {
  pass: '\x1b[32m',
  fail: '\x1b[31m',
  dim: '\x1b[2m',
  reset: '\x1b[0m',
};

function extractDashboardUrl(stderr) {
  const m = stderr.match(/Dashboard:\s+(http:\/\/[^\s]+)/);
  return m ? m[1] : null;
}

function startServer() {
  const srv = spawn('node', ['dist/index.js'], {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, LOG_LEVEL: 'warn' },
  });

  const stderrChunks = [];
  srv.stderr.on('data', (d) => stderrChunks.push(d.toString()));
  srv.stdout.setEncoding('utf8');

  const pending = new Map();
  let msgId = 0;
  let buf = '';

  srv.stdout.on('data', (chunk) => {
    buf += chunk;
    let idx;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line) continue;
      try {
        const obj = JSON.parse(line);
        if (typeof obj.id === 'number' && pending.has(obj.id)) {
          const resolve = pending.get(obj.id);
          pending.delete(obj.id);
          resolve(obj);
        }
      } catch {
        void 0;
      }
    }
  });

  const send = (method, params) => {
    const id = ++msgId;
    const req = { jsonrpc: '2.0', id, method, params };
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`timeout on ${method}`));
      }, CALL_TIMEOUT);
      pending.set(id, (resp) => {
        clearTimeout(t);
        resolve(resp);
      });
      srv.stdin.write(JSON.stringify(req) + '\n');
    });
  };

  return { srv, send, stderrChunks };
}

async function waitForDashboard(stderrChunks, maxWaitMs = 15_000) {
  const start = Date.now();
  while (Date.now() - start < maxWaitMs) {
    const url = extractDashboardUrl(stderrChunks.join(''));
    if (url) return url;
    await new Promise((r) => setTimeout(r, 100));
  }
  return null;
}

const results = [];
const record = (name, passed, detail) => results.push({ name, passed, detail });

function collectWsEvents(ws, predicates, timeoutMs) {
  const collected = {};
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(collected), timeoutMs);
    ws.on('message', (raw) => {
      try {
        const evt = JSON.parse(raw.toString());
        for (const [key, pred] of Object.entries(predicates)) {
          if (!collected[key] && pred(evt)) {
            collected[key] = evt;
          }
        }
        if (Object.keys(predicates).every((k) => collected[k])) {
          clearTimeout(timer);
          resolve(collected);
        }
      } catch {
        void 0;
      }
    });
  });
}

async function main() {
  console.log(`${colors.dim}Phase 3 dashboard smoke test${colors.reset}\n`);

  const { srv, send, stderrChunks } = startServer();

  try {
    const dashUrl = await waitForDashboard(stderrChunks);
    if (!dashUrl) {
      record('D0: banner with dashboard URL on stderr', false, 'banner never printed within 15s');
      return;
    }
    record('D0: dashboard URL advertised on stderr', true, dashUrl);

    await send('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'phase3-smoke', version: '0.0.1' },
    });

    // D1: HTTP endpoints
    try {
      const health = await fetch(`${dashUrl}/api/health`).then((r) => r.json());
      const ok = health?.status === 'ok' && typeof health.uiDist === 'string';
      record('D1a: GET /api/health responds OK', ok, JSON.stringify(health).slice(0, 140));
    } catch (err) {
      record('D1a: GET /api/health responds OK', false, err.message);
    }

    try {
      const r = await fetch(`${dashUrl}/`);
      const html = await r.text();
      const looksLikeSpa = r.ok && html.includes('<div id="root">') && html.includes('/assets/');
      record(
        'D1b: GET / serves Vite bundle index.html',
        looksLikeSpa,
        `status=${r.status} contentLen=${html.length}`,
      );
    } catch (err) {
      record('D1b: GET / serves Vite bundle index.html', false, err.message);
    }

    // D2: WebSocket connects & sends initial snapshot
    const wsUrl = dashUrl.replace(/^http/, 'ws') + '/ws';
    const ws = new WebSocket(wsUrl);
    await once(ws, 'open');
    const firstMsg = await Promise.race([
      once(ws, 'message').then(([raw]) => JSON.parse(raw.toString())),
      new Promise((resolve) => setTimeout(() => resolve(null), 5000)),
    ]);
    const gotSnapshot = firstMsg?.type === 'session:snapshot';
    record(
      'D2: WebSocket /ws sends session:snapshot on connect',
      gotSnapshot,
      firstMsg ? `type=${firstMsg.type}` : 'no message within 5s',
    );

    // D3: drive MCP, verify event stream
    const collectPromise = collectWsEvents(
      ws,
      {
        sessionStarted: (e) => e.type === 'session:started',
        actionExec: (e) => e.type === 'action:executing' && e.payload?.tool === 'observe_page',
        actionDone: (e) => e.type === 'action:completed' && e.payload?.tool === 'observe_page',
        previewFrame: (e) => e.type === 'preview:frame',
        sessionEnded: (e) => e.type === 'session:ended',
      },
      EVENT_WAIT,
    );

    const startResp = await send('tools/call', {
      name: 'start_qa_session',
      arguments: { url: 'https://example.com', goals: 'Phase 3 smoke' },
    });
    const startPayload = JSON.parse(startResp.result.content[0].text);
    if (!startPayload?.success) {
      record('D3: MCP drive → event stream', false, `start failed: ${JSON.stringify(startPayload)}`);
      return;
    }

    await send('tools/call', { name: 'observe_page', arguments: {} });
    // Give the preview loop two cycles to produce at least one frame.
    await new Promise((r) => setTimeout(r, 5000));

    await send('tools/call', {
      name: 'end_qa_session',
      arguments: { summary: 'Phase 3 smoke run' },
    });

    const collected = await collectPromise;

    record(
      'D3a: session:started received',
      !!collected.sessionStarted,
      collected.sessionStarted ? `sessionId=${collected.sessionStarted.payload.sessionId}` : 'missing',
    );
    record(
      'D3b: action:executing for observe_page',
      !!collected.actionExec,
      collected.actionExec ? 'ok' : 'missing',
    );
    record(
      'D3c: action:completed for observe_page',
      !!collected.actionDone,
      collected.actionDone ? `durationMs=${collected.actionDone.payload.durationMs}` : 'missing',
    );
    record(
      'D3d: preview:frame received (live streaming)',
      !!collected.previewFrame,
      collected.previewFrame
        ? `mime=${collected.previewFrame.payload.mimeType} bytes~${Math.floor((collected.previewFrame.payload.base64?.length ?? 0) * 0.75)}`
        : 'missing',
    );
    record(
      'D3e: session:ended received',
      !!collected.sessionEnded,
      collected.sessionEnded ? 'ok' : 'missing',
    );

    ws.close();
  } catch (err) {
    record('runner', false, `threw: ${err.message}`);
  } finally {
    srv.kill('SIGTERM');
    setTimeout(() => srv.kill('SIGKILL'), 3000).unref();
  }

  console.log('\n=== RESULTS ===');
  let failures = 0;
  for (const r of results) {
    const icon = r.passed
      ? `${colors.pass}PASS${colors.reset}`
      : `${colors.fail}FAIL${colors.reset}`;
    console.log(`  [${icon}] ${r.name}`);
    console.log(`         ${colors.dim}${r.detail}${colors.reset}`);
    if (!r.passed) failures += 1;
  }
  process.exit(failures === 0 ? 0 : 1);
}

main();
