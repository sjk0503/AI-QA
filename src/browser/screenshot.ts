import path from 'node:path';
import type { Page } from 'playwright';
import * as storage from '../session/storage.js';

export type ScreenshotResult = {
  path: string;
  bytes: number;
  base64?: string;
};

export async function captureScreenshot(
  page: Page,
  sessionId: string,
  opts: { fullPage?: boolean; includeBase64?: boolean } = {},
): Promise<ScreenshotResult> {
  await storage.ensureSessionDirs(sessionId);
  const filename = `${Date.now()}.png`;
  const filePath = path.join(storage.getScreenshotsDir(sessionId), filename);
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
