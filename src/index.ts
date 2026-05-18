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

async function handleUnexpectedBrowserClose(): Promise<void> {
  const active = session.getActiveSession();
  if (!active) return;
  logger.warn({ sessionId: active.id }, 'browser died mid-session — emergency wrap');
  preview.stopPreviewLoop();
  try {
    const ended = await session.endSession(
      '(Browser disconnected unexpectedly — session auto-ended by ai-qa. State may be incomplete.)',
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

async function shutdown(signal: string, exitCode = 0): Promise<never> {
  logger.info({ signal }, 'shutting down');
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
