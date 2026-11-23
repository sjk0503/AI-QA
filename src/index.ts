#!/usr/bin/env node
import open from 'open';
import * as browser from './browser/controller.js';
import { getLoadWarning, loadConfig } from './config.js';
import { startDashboard, type DashboardHandle } from './dashboard/index.js';
import * as preview from './dashboard/preview.js';
import { logger } from './logger.js';
import { startMcpServer } from './mcp/server.js';
import * as events from './session/events.js';
import * as session from './session/manager.js';
import * as report from './session/report.js';

let dashboard: DashboardHandle | null = null;

async function handleUnexpectedBrowserClose(reason: string): Promise<void> {
  const active = session.getActiveSession();
  if (!active) return;
  logger.warn({ sessionId: active.id, reason }, 'browser went away mid-session — emergency wrap');
  preview.stopPreviewLoop();
  // If only the QA tab was closed, Chromium is still running; don't leave it
  // behind. Close it while the session is still active, so a start_qa_session
  // arriving meanwhile is refused instead of getting a browser we then kill.
  await browser.close().catch((err) => logger.warn({ err }, 'error closing browser after emergency wrap'));
  try {
    const ended = await session.endSession(
      `(Browser closed unexpectedly: ${reason}. Session auto-ended by ai-qa. State may be incomplete.)`,
    );
    if (ended) {
      const reportPaths = await report.generateReport(ended);
      events.emit('session:ended', { sessionId: ended.id, reportPath: reportPaths });
      logger.info({ sessionId: ended.id, reportPaths }, 'emergency report generated');
    }
  } catch (err) {
    logger.error({ err }, 'failed to generate emergency report');
  }
}

let shuttingDown = false;

async function shutdown(signal: string, exitCode = 0): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'shutting down');
  preview.stopPreviewLoop();
  try {
    if (dashboard) await dashboard.close();
  } catch (err) {
    logger.warn({ err }, 'error closing dashboard');
  }
  try {
    await browser.close();
  } catch (err) {
    logger.warn({ err }, 'error closing browser');
  }
  process.exit(exitCode);
}

const printBanner = (url: string): void => {
  const lines = [
    '',
    '  ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━',
    '   AI-QA running',
    `   Dashboard: ${url}`,
    '   MCP:       stdio (connect from Claude Code)',
    '  ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━',
    '',
  ];
  // Banner to stderr - stdout is reserved for the MCP JSON-RPC stream.
  process.stderr.write(lines.join('\n'));
};

async function main(): Promise<void> {
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGHUP', () => void shutdown('SIGHUP'));
  // The MCP client owns our stdin. When it exits without signalling us (crash,
  // kill -9, closed terminal), stdin ends; without this the dashboard server
  // kept the process alive forever, with its Chromium window still open.
  process.stdin.on('end', () => void shutdown('stdin closed'));
  process.stdin.on('close', () => void shutdown('stdin closed'));
  process.on('uncaughtException', (err) => {
    logger.fatal({ err }, 'uncaughtException');
    void shutdown('uncaughtException', 1);
  });
  process.on('unhandledRejection', (reason) => {
    logger.fatal({ reason }, 'unhandledRejection');
    void shutdown('unhandledRejection', 1);
  });

  const config = loadConfig();
  const warn = getLoadWarning();
  if (warn) {
    logger.warn({ parseError: warn }, 'ai-qa config.json invalid; using defaults');
  }
  logger.info({ config }, 'config loaded');

  browser.setUnexpectedCloseHandler(handleUnexpectedBrowserClose);

  dashboard = await startDashboard();
  printBanner(dashboard.url);

  // Auto-open only when a human started us in a TTY. MCP-spawned processes
  // (e.g. Claude Code) would pop open a surprise tab every time, which is
  // annoying and wrong - they skip the auto-open entirely.
  if (process.stdin.isTTY) {
    try {
      await open(dashboard.url);
    } catch (err) {
      logger.warn({ err }, 'failed to auto-open dashboard');
    }
  }

  await startMcpServer();
}

main().catch((err) => {
  logger.fatal({ err }, 'failed to start ai-qa');
  process.exit(1);
});
