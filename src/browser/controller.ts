import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { loadConfig } from '../config.js';
import { logger } from '../logger.js';

let browser: Browser | null = null;
let context: BrowserContext | null = null;
let page: Page | null = null;
let intentionalClose = false;
let unexpectedCloseHandler: ((reason: string) => Promise<void>) | null = null;

export function setUnexpectedCloseHandler(
  handler: ((reason: string) => Promise<void>) | null,
): void {
  unexpectedCloseHandler = handler;
}

const notifyUnexpectedClose = (reason: string): void => {
  logger.warn({ reason }, 'browser closed unexpectedly');
  if (!unexpectedCloseHandler) return;
  void unexpectedCloseHandler(reason).catch((err) =>
    logger.error({ err }, 'unexpected close handler threw'),
  );
};

const launchBrowser = async (): Promise<Browser> => {
  const config = loadConfig();
  logger.info({ browserArgs: config.browserArgs }, 'launching chromium (headed)');
  const b = await chromium.launch({ headless: false, args: config.browserArgs });
  intentionalClose = false;
  b.on('disconnected', () => {
    // A browser we already replaced or closed must not tear down the current one.
    if (b !== browser) return;
    browser = null;
    context = null;
    page = null;
    if (!intentionalClose) notifyUnexpectedClose('browser disconnected');
  });
  logger.info('chromium launched');
  return b;
};

/**
 * Return the active page, launching Chromium if needed. A browser that is
 * still running is reused: before, a closed tab made this launch a second
 * Chromium and orphan the first, whose later exit then ended the new session.
 */
export async function launch(): Promise<Page> {
  if (browser?.isConnected() && page && !page.isClosed()) {
    logger.info('browser already launched; reusing active page');
    return page;
  }

  if (!browser || !browser.isConnected()) {
    browser = await launchBrowser();
    context = null;
    page = null;
  }

  if (!context) {
    const ctx = await browser.newContext();
    ctx.on('close', () => {
      if (ctx === context) context = null;
    });
    context = ctx;
  }

  const p = await context.newPage();
  p.on('crash', () => logger.warn('page crashed'));
  // Closing the QA tab (not the whole window) left the session stuck with
  // "Browser not launched" errors; treat it like a disconnect.
  p.on('close', () => {
    if (p !== page) return;
    page = null;
    if (!intentionalClose) notifyUnexpectedClose('qa tab closed');
  });
  page = p;
  intentionalClose = false;
  return p;
}

export async function navigate(url: string): Promise<Page> {
  const p = getCurrentPageStrict();
  logger.info({ url }, 'navigate');
  await p.goto(url, { waitUntil: 'domcontentloaded' });
  return p;
}

export function getCurrentPage(): Page | null {
  if (!page || page.isClosed()) return null;
  return page;
}

export function getCurrentPageStrict(): Page {
  const p = getCurrentPage();
  if (!p) {
    throw new Error('Browser not launched. Call start_qa_session first.');
  }
  return p;
}

export async function close(): Promise<void> {
  intentionalClose = true;
  try {
    if (page && !page.isClosed()) await page.close();
  } catch (err) {
    logger.warn({ err }, 'error closing page');
  }
  try {
    if (context) await context.close();
  } catch (err) {
    logger.warn({ err }, 'error closing context');
  }
  try {
    if (browser) await browser.close();
  } catch (err) {
    logger.warn({ err }, 'error closing browser');
  }
  page = null;
  context = null;
  browser = null;
  logger.info('browser closed');
}
