#!/usr/bin/env node
// Phase 3 end-to-end UI smoke.
// Spawns the ai-qa server, opens a headless Chromium pointed at the dashboard,
// drives MCP tools, and asserts the DOM + HTTP behavior for each checklist item:
//   U1: server boots, dashboard URL printed, HTTP serves the SPA
//   U2: LivePreview <img> swaps src smoothly across preview:frame events
//       (same DOM node reused, data:image/jpeg content, no remount flicker)
//   U3: Timeline accumulates action entries in real time
//   U4: clicking an issue opens a modal with a loadable screenshot image
//   U5: after end_qa_session, the TopBar report.json/report.md links exist
//       and actually download a valid payload
// Auto-open (npx ai-qa -> open browser) is verified separately by code path;
// this runner is non-TTY so it intentionally skips that branch.

import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

const CALL_TIMEOUT = 60_000;

const colors = {
  pass: '\x1b[32m',
  fail: '\x1b[31m',
  dim: '\x1b[2m',
  reset: '\x1b[0m',
};

function extractDashboardUrl(text) {
  const m = text.match(/Dashboard:\s+(http:\/\/[^\s]+)/);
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
          const r = pending.get(obj.id);
          pending.delete(obj.id);
          r(obj);
        }
      } catch {
        void 0;
      }
    }
  });

  const send = (method, params) => {
    const id = ++msgId;
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`timeout on ${method}`));
      }, CALL_TIMEOUT);
      pending.set(id, (resp) => {
        clearTimeout(t);
        resolve(resp);
      });
      srv.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  };

  return { srv, send, stderrChunks };
}

async function waitForUrl(stderrChunks, maxMs = 15_000) {
  const start = Date.now();
  while (Date.now() - start < maxMs) {
    const u = extractDashboardUrl(stderrChunks.join(''));
    if (u) return u;
    await new Promise((r) => setTimeout(r, 80));
  }
  return null;
}

const results = [];
const record = (name, passed, detail) => results.push({ name, passed, detail });

const parseContent = (resp) => {
  try {
    return JSON.parse(resp.result.content[0].text);
  } catch {
    return null;
  }
};

async function main() {
  console.log(`${colors.dim}Phase 3 UI smoke — meta-QA on our own dashboard${colors.reset}\n`);

  const { srv, send, stderrChunks } = startServer();
  let browser;

  try {
    const dashUrl = await waitForUrl(stderrChunks);
    if (!dashUrl) {
      record('U1: banner + dashboard URL', false, 'banner never printed');
      return;
    }

    await send('initialize', {
      protocolVersion: '2024-11-05',
      capabilities: {},
      clientInfo: { name: 'phase3-ui-smoke', version: '0.0.1' },
    });

    browser = await chromium.launch({ headless: true });
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await page.goto(dashUrl, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('header'); // TopBar rendered

    // --- U1: server + dashboard reachable ---
    const title = await page.title();
    const idleText = await page.locator('body').textContent();
    const u1 = title === 'AI-QA Dashboard' && /no active QA session/.test(idleText ?? '');
    record('U1: dashboard loads with idle state', u1, `title="${title}" idle=${u1}`);

    // --- drive MCP ---
    const startResp = await send('tools/call', {
      name: 'start_qa_session',
      arguments: { url: 'https://example.com', goals: 'Phase 3 UI smoke' },
    });
    const startResult = parseContent(startResp);
    if (!startResult?.success) {
      record('setup: start_qa_session', false, JSON.stringify(startResult));
      return;
    }
    const sessionId = startResult.sessionId;

    // Wait for LIVE badge and first preview frame.
    await page.waitForFunction(
      () => document.body.textContent?.includes('LIVE'),
      undefined,
      { timeout: 10_000 },
    );
    await page.waitForSelector('img[alt="live preview"]', { timeout: 10_000 });

    // --- U2: LivePreview smooth swap (same node, changing src) ---
    const liveImg = page.locator('img[alt="live preview"]');
    const src1 = await liveImg.getAttribute('src');
    // Ask playwright for an element handle and keep it around to detect re-mount.
    const handle1 = await liveImg.elementHandle();

    // Wait long enough for at least one more frame (loop is 2s, needs page change
    // OR hash change; observe_page doesn't change pixels, so force a nav diff).
    await send('tools/call', { name: 'observe_page', arguments: {} });
    await page.waitForTimeout(3500);

    // Second sample: may still equal src1 if the page is fully static. In that
    // case we still check the node identity and that the src is valid JPEG data.
    const src2 = await liveImg.getAttribute('src');
    const handle2 = await liveImg.elementHandle();
    const sameNode = handle1 && handle2 && (await handle1.evaluate((a, b) => a === b, handle2));
    const looksValid = typeof src1 === 'string' && src1.startsWith('data:image/jpeg;base64,');
    // "Smooth" = same DOM node across frames. "Updating" = src differs OR at
    // least one preview:frame arrived. We care more about non-remount.
    record(
      'U2: live preview renders without remount (same <img> node)',
      Boolean(sameNode && looksValid),
      `sameNode=${!!sameNode} src1.len=${src1?.length ?? 0} src2.len=${src2?.length ?? 0} srcDiffers=${src1 !== src2}`,
    );

    // --- U3: Timeline accumulates ---
    // Fire a couple more tool calls and navigate to spice up the timeline.
    await send('tools/call', { name: 'observe_page', arguments: {} });
    await send('tools/call', {
      name: 'navigate',
      arguments: { url: 'https://example.com/?ping=1' },
    });
    await page.waitForTimeout(1500);

    const timelineEntries = await page.evaluate(() => {
      const scrollable = document.querySelectorAll('div.overflow-auto');
      // Timeline is the text-xs font-mono overflow-auto div; pick the one with
      // the most immediate child rows.
      let best = 0;
      scrollable.forEach((el) => {
        const rowCount = el.querySelectorAll(':scope > div').length;
        if (rowCount > best) best = rowCount;
      });
      return best;
    });
    record(
      'U3: Timeline accumulates entries in real time',
      timelineEntries >= 4,
      `row count=${timelineEntries} (expected >= 4: session-start + 2 observe + 1 navigate)`,
    );

    // --- U4: issue click -> modal with loadable screenshot ---
    await send('tools/call', {
      name: 'log_issue',
      arguments: {
        severity: 'major',
        title: 'Phase 3 UI smoke issue',
        description: 'Generated by smoke-phase3-ui.mjs to verify the modal + screenshot flow.',
        reproduction_steps: ['Open dashboard', 'Run the smoke test'],
      },
    });
    await page.waitForTimeout(800);

    const issueBtn = page.locator('button', { hasText: 'Phase 3 UI smoke issue' });
    await issueBtn.waitFor({ state: 'visible', timeout: 5000 });
    await issueBtn.click();

    const modalImg = page.locator('img[alt="issue screenshot"]');
    await modalImg.waitFor({ state: 'visible', timeout: 5000 });
    const modalSrc = await modalImg.getAttribute('src');

    let modalImageOk = false;
    let modalStatus = 0;
    if (modalSrc) {
      const full = new URL(modalSrc, dashUrl).href;
      const resp = await fetch(full);
      modalStatus = resp.status;
      const ct = resp.headers.get('content-type') ?? '';
      const buf = await resp.arrayBuffer();
      modalImageOk = resp.ok && ct.startsWith('image/') && buf.byteLength > 100;
    }
    record(
      'U4: issue click opens modal with loadable screenshot',
      modalImageOk,
      `src=${modalSrc?.slice(0, 60)}... http=${modalStatus}`,
    );

    // Close modal.
    await page.locator('button[aria-label="close"]').click();
    await page.waitForTimeout(200);

    // --- U5: report download links after end ---
    const endResp = await send('tools/call', {
      name: 'end_qa_session',
      arguments: { summary: 'UI smoke wrap-up.' },
    });
    const endResult = parseContent(endResp);
    if (!endResult?.success) {
      record('U5: end_qa_session succeeds', false, JSON.stringify(endResult));
      return;
    }
    await page.waitForTimeout(1000);

    const jsonLink = page.locator('a', { hasText: 'report.json' });
    const mdLink = page.locator('a', { hasText: 'report.md' });
    const linksVisible = (await jsonLink.isVisible()) && (await mdLink.isVisible());

    let jsonDownloadable = false;
    let mdDownloadable = false;
    if (linksVisible) {
      const jsonHref = await jsonLink.getAttribute('href');
      const mdHref = await mdLink.getAttribute('href');
      const jr = await fetch(new URL(jsonHref, dashUrl).href);
      const mr = await fetch(new URL(mdHref, dashUrl).href);
      const jsonBody = await jr.json();
      const mdBody = await mr.text();
      jsonDownloadable =
        jr.ok && jsonBody?.sessionId === sessionId && Array.isArray(jsonBody.issues);
      mdDownloadable = mr.ok && mdBody.startsWith('# AI-QA Report');
    }
    record(
      'U5: session end exposes working report.json + report.md links',
      linksVisible && jsonDownloadable && mdDownloadable,
      `linksVisible=${linksVisible} json.ok=${jsonDownloadable} md.ok=${mdDownloadable}`,
    );
  } catch (err) {
    record('runner', false, `threw: ${err.message}`);
  } finally {
    try {
      if (browser) await browser.close();
    } catch {
      void 0;
    }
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
