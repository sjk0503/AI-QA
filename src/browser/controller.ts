import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { loadConfig } from '../config.js';
import { logger } from '../logger.js';

let browser: Browser | null = null;
let context: BrowserContext | null = null;
let page: Page | null = null;
let intentionalClose = false;
let unexpectedCloseHandler: (() => Promise<void>) | null = null;

export function setUnexpectedCloseHandler(handler: (() => Promise<void>) | null): void {
  unexpectedCloseHandler = handler;
}

export async function launch(): Promise<Page> {
  if (browser && context && page && !page.isClosed()) {
    logger.info('browser already launched; reusing active page');
    return page;
  }

  const config = loadConfig();
  logger.info({ browserArgs: config.browserArgs }, 'launching chromium (headed)');
  browser = await chromium.launch({ headless: false, args: config.browserArgs });
  intentionalClose = false;

  browser.on('disconnected', () => {
    if (intentionalClose) return;
    logger.warn('browser disconnected unexpectedly');
    browser = null;
    context = null;
    page = null;
    if (unexpectedCloseHandler) {
      void unexpectedCloseHandler().catch((err) =>
        logger.error({ err }, 'unexpected close handler threw'),
      );
    }
  });

  context = await browser.newContext();
  page = await context.newPage();
  page.on('crash', () => {
    logger.warn('page crashed');
  });
  logger.info('chromium launched');
  return page;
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
