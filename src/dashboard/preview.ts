import { createHash } from 'node:crypto';
import * as browser from '../browser/controller.js';
import { loadConfig } from '../config.js';
import { logger } from '../logger.js';
import * as events from '../session/events.js';

let timer: NodeJS.Timeout | null = null;
let lastHash = '';
let inFlight = false;

const captureOnce = async (quality: number): Promise<void> => {
  if (inFlight) return;
  const page = browser.getCurrentPage();
  if (!page) return;

  inFlight = true;
  try {
    const buf = await page.screenshot({ type: 'jpeg', quality, fullPage: false });
    const hash = createHash('md5').update(buf).digest('hex');
    if (hash === lastHash) return;
    lastHash = hash;
    events.emit('preview:frame', {
      base64: buf.toString('base64'),
      mimeType: 'image/jpeg',
      timestamp: Date.now(),
    });
  } catch (err) {
    logger.debug({ err }, 'preview frame capture failed (page likely closed)');
  } finally {
    inFlight = false;
  }
};

export function startPreviewLoop(intervalMs?: number): void {
  if (timer) return;
  const config = loadConfig();
  const resolvedInterval = intervalMs ?? config.previewIntervalMs;
  const quality = config.screenshotQuality;
  lastHash = '';
  timer = setInterval(() => {
    void captureOnce(quality);
  }, resolvedInterval);
  logger.info({ intervalMs: resolvedInterval, quality }, 'preview loop started');
}

export function stopPreviewLoop(): void {
  if (!timer) return;
  clearInterval(timer);
  timer = null;
  lastHash = '';
  logger.info('preview loop stopped');
}
