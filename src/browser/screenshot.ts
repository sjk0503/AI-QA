import { randomBytes } from 'node:crypto';
import path from 'node:path';
import type { Page } from 'playwright';
import * as storage from '../session/storage.js';

export type ScreenshotResult = {
  path: string;
  bytes: number;
  base64?: string;
};

// `<ms>-<random>.png`: two captures in the same millisecond (capture_screenshot
// followed by log_issue) used to overwrite each other.
const newFilename = (): string => `${Date.now()}-${randomBytes(3).toString('hex')}.png`;

export async function captureScreenshot(
  page: Page,
  sessionId: string,
  opts: { fullPage?: boolean; includeBase64?: boolean } = {},
): Promise<ScreenshotResult> {
  await storage.ensureSessionDirs(sessionId);
  const filePath = path.join(storage.getScreenshotsDir(sessionId), newFilename());
  const buffer = await page.screenshot({
    path: filePath,
    fullPage: opts.fullPage ?? false,
    type: 'png',
  });
  const result: ScreenshotResult = { path: filePath, bytes: buffer.length };
  if (opts.includeBase64) {
    result.base64 = buffer.toString('base64');
  }
  return result;
}
