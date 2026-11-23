import { statSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import * as browser from '../../browser/controller.js';
import * as snapshot from '../../browser/snapshot.js';
import { loadConfig } from '../../config.js';
import * as session from '../../session/manager.js';
import { logger } from '../../logger.js';
import { qaUrl } from './url.js';

type PageState = { url: string; title: string; domHash: string };

export const clickAndVerifyShape = {
  selector: z
    .string()
    .min(1)
    .describe(
      'Playwright selector. Supports CSS (`#id`), role (`role=button[name="Submit"]`), text (`text=Click me`), etc.',
    ),
  expectation: z
    .string()
    .describe(
      'Specific expected change in plain English. Good: "로그인 모달이 열림", "상품 상세 페이지로 이동", "에러 토스트 노출". Bad: "something happens", "works", "뭔가 바뀜". The returned diff (url/title/DOM hash/console/network) is YOUR evidence to judge against this expectation - the tool does not judge for you.',
    ),
  waitMs: z
    .number()
    .int()
    .min(0)
    .max(30000)
    .optional()
    .describe('Wait time after click in ms. Defaults to the configured defaultWaitMs (1500).'),
};

const clickAndVerifyInput = z.object(clickAndVerifyShape);
export type ClickAndVerifyInput = z.infer<typeof clickAndVerifyInput>;

type ClickAndVerifyResult =
  | {
      success: true;
      selector: string;
      expectation: string;
      before: PageState;
      after: PageState;
      diff: {
        urlChanged: boolean;
        titleChanged: boolean;
        domChanged: boolean;
        newConsoleLogs: snapshot.ConsoleLogEvent[];
        newConsoleErrors: snapshot.ConsoleLogEvent[];
        newNetworkErrors: snapshot.NetworkErrorEvent[];
      };
    }
  | { success: false; error: string; selector?: string; expectation?: string };

export async function clickAndVerify(input: ClickAndVerifyInput): Promise<ClickAndVerifyResult> {
  const config = loadConfig();
  const waitMs = input.waitMs ?? config.defaultWaitMs;
  try {
    const page = browser.getCurrentPage();
    if (!page) {
      return { success: false, error: 'Browser not launched. Call start_qa_session first.' };
    }
    if (!session.getActiveSession()) {
      return { success: false, error: 'No active QA session. Call start_qa_session first.' };
    }

    const markerTs = Date.now();
    const before: PageState = {
      url: page.url(),
      title: await page.title(),
      domHash: await snapshot.captureDOMHash(page),
    };

    try {
      await page.click(input.selector, { timeout: 5000 });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      logger.warn({ selector: input.selector, err }, 'click failed');
      return {
        success: false,
        error: `Click failed: ${message}`,
        selector: input.selector,
        expectation: input.expectation,
      };
    }

    session.recordClick();
    await page.waitForTimeout(waitMs);

    const after: PageState = {
      url: page.url(),
      title: await page.title(),
      domHash: await snapshot.captureDOMHash(page),
    };

    if (before.url !== after.url) session.recordNavigation(after.url, after.title);

    const newConsoleLogs = snapshot.captureConsoleLogs(page, markerTs);
    const newNetworkErrors = snapshot.captureNetworkErrors(page, markerTs);
    const newConsoleErrors = newConsoleLogs.filter(
      (l) => l.level === 'error' || l.level === 'pageerror',
    );

    return {
      success: true,
      selector: input.selector,
      expectation: input.expectation,
      before,
      after,
      diff: {
        urlChanged: before.url !== after.url,
        titleChanged: before.title !== after.title,
        domChanged: before.domHash !== after.domHash,
        newConsoleLogs,
        newConsoleErrors,
        newNetworkErrors,
      },
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error({ err }, 'click_and_verify failed');
    return { success: false, error: message };
  }
}

export const fillInputShape = {
  selector: z
    .string()
    .min(1)
    .describe('Playwright selector targeting an input/textarea/contenteditable.'),
  value: z.string().describe('Text to fill. Replaces any existing value.'),
};

const fillInputInput = z.object(fillInputShape);
export type FillInputInput = z.infer<typeof fillInputInput>;

type FillInputResult =
  | {
      success: true;
      selector: string;
      before: { url: string; title: string };
      after: { url: string; title: string };
    }
  | { success: false; error: string; selector?: string };

export async function fillInput(input: FillInputInput): Promise<FillInputResult> {
  try {
    const page = browser.getCurrentPage();
    if (!page) {
      return { success: false, error: 'Browser not launched. Call start_qa_session first.' };
    }
    if (!session.getActiveSession()) {
      return { success: false, error: 'No active QA session. Call start_qa_session first.' };
    }

    const before = { url: page.url(), title: await page.title() };

    try {
      await page.fill(input.selector, input.value, { timeout: 5000 });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      logger.warn({ selector: input.selector, err }, 'fill failed');
      return { success: false, error: `Fill failed: ${message}`, selector: input.selector };
    }

    session.recordFill();

    const after = { url: page.url(), title: await page.title() };
    return { success: true, selector: input.selector, before, after };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error({ err }, 'fill_input failed');
    return { success: false, error: message };
  }
}

export const uploadFileShape = {
  selector: z
    .string()
    .min(1)
    .describe(
      'Selector for the <input type="file"> element. Dropzones usually hide the real input — inspect the DOM and target that hidden input (e.g. `input[type="file"]`, or a specific nested one).',
    ),
  filePath: z
    .union([z.string().min(1), z.array(z.string().min(1)).min(1)])
    .describe(
      'Absolute path (or array of paths for multi-file inputs) to the file(s) on disk. Must exist and be readable.',
    ),
  waitMs: z
    .number()
    .int()
    .min(0)
    .max(120_000)
    .optional()
    .describe(
      'Wait time after the upload fires (lets the app parse/react) in ms. Defaults to configured defaultWaitMs (1500). For big files (30MB+) or slow parsers, bump to 10000+.',
    ),
};

const uploadFileInput = z.object(uploadFileShape);
export type UploadFileInput = z.infer<typeof uploadFileInput>;

type UploadFileResult =
  | {
      success: true;
      selector: string;
      files: Array<{ path: string; bytes: number }>;
      before: { url: string; title: string };
      after: { url: string; title: string };
      newConsoleErrors: snapshot.ConsoleLogEvent[];
      newNetworkErrors: snapshot.NetworkErrorEvent[];
    }
  | { success: false; error: string; selector?: string };

export async function uploadFile(input: UploadFileInput): Promise<UploadFileResult> {
  const config = loadConfig();
  const waitMs = input.waitMs ?? config.defaultWaitMs;
  try {
    const page = browser.getCurrentPage();
    if (!page) {
      return { success: false, error: 'Browser not launched. Call start_qa_session first.' };
    }
    if (!session.getActiveSession()) {
      return { success: false, error: 'No active QA session. Call start_qa_session first.' };
    }

    const paths = Array.isArray(input.filePath) ? input.filePath : [input.filePath];
    const files: Array<{ path: string; bytes: number }> = [];
    for (const p of paths) {
      // Relative paths would resolve against the MCP server's cwd, not the agent's.
      if (!path.isAbsolute(p)) {
        return { success: false, error: `filePath must be absolute: ${p}`, selector: input.selector };
      }
      let size: number;
      try {
        const st = statSync(p);
        if (!st.isFile()) {
          return { success: false, error: `Not a regular file: ${p}`, selector: input.selector };
        }
        size = st.size;
      } catch {
        return { success: false, error: `File not found: ${p}`, selector: input.selector };
      }
      files.push({ path: p, bytes: size });
    }

    const markerTs = Date.now();
    const before = { url: page.url(), title: await page.title() };

    try {
      await page.setInputFiles(input.selector, paths, { timeout: 10_000 });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      logger.warn({ selector: input.selector, err }, 'upload failed');
      return { success: false, error: `Upload failed: ${message}`, selector: input.selector };
    }

    session.recordFill();
    await page.waitForTimeout(waitMs);

    const after = { url: page.url(), title: await page.title() };
    const newConsoleLogs = snapshot.captureConsoleLogs(page, markerTs);
    const newNetworkErrors = snapshot.captureNetworkErrors(page, markerTs);
    const newConsoleErrors = newConsoleLogs.filter(
      (l) => l.level === 'error' || l.level === 'pageerror',
    );

    return {
      success: true,
      selector: input.selector,
      files,
      before,
      after,
      newConsoleErrors,
      newNetworkErrors,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error({ err }, 'upload_file failed');
    return { success: false, error: message };
  }
}

export const scrollPageShape = {
  to: z
    .union([z.literal('top'), z.literal('bottom'), z.number()])
    .optional()
    .describe(
      'Scroll destination. "top" = scroll to top, "bottom" = scroll to bottom (triggers lazy-load / infinite scroll), or a number = absolute pixel offset from the top. Ignored if `selector` is provided.',
    ),
  selector: z
    .string()
    .optional()
    .describe(
      'If provided, scroll this element into view (Playwright scrollIntoViewIfNeeded). Takes precedence over `to`. Use this when you know a specific off-screen element you want to reach.',
    ),
};

const scrollPageInput = z.object(scrollPageShape);
export type ScrollPageInput = z.infer<typeof scrollPageInput>;

type ScrollPageResult =
  | {
      success: true;
      scrollY: number;
      scrollHeight: number;
      innerHeight: number;
      atBottom: boolean;
      atTop: boolean;
    }
  | { success: false; error: string };

export async function scrollPage(input: ScrollPageInput): Promise<ScrollPageResult> {
  try {
    const page = browser.getCurrentPage();
    if (!page) {
      return { success: false, error: 'Browser not launched. Call start_qa_session first.' };
    }
    if (!session.getActiveSession()) {
      return { success: false, error: 'No active QA session. Call start_qa_session first.' };
    }

    if (input.selector) {
      try {
        await page.locator(input.selector).scrollIntoViewIfNeeded({ timeout: 5000 });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return { success: false, error: `scrollIntoView failed: ${message}` };
      }
    } else {
      const target = input.to ?? 'bottom';
      if (target === 'top') {
        await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior }));
      } else if (target === 'bottom') {
        await page.evaluate(() =>
          window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' as ScrollBehavior }),
        );
      } else {
        await page.evaluate(
          (y) => window.scrollTo({ top: y, behavior: 'instant' as ScrollBehavior }),
          target,
        );
      }
    }

    await page.waitForTimeout(300);

    const metrics = await page.evaluate(() => ({
      scrollY: Math.round(window.scrollY),
      scrollHeight: document.documentElement.scrollHeight,
      innerHeight: window.innerHeight,
    }));

    const atBottom = metrics.scrollY + metrics.innerHeight >= metrics.scrollHeight - 2;
    const atTop = metrics.scrollY <= 2;

    return { success: true, ...metrics, atBottom, atTop };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error({ err }, 'scroll_page failed');
    return { success: false, error: message };
  }
}

export const navigateShape = {
  url: qaUrl('URL to navigate the active page to. http, https or file only.'),
};

const navigateInput = z.object(navigateShape);
export type NavigateInput = z.infer<typeof navigateInput>;

type NavigateResult =
  | { success: true; url: string; title: string }
  | { success: false; error: string };

export async function navigate(input: NavigateInput): Promise<NavigateResult> {
  try {
    const page = browser.getCurrentPage();
    if (!page) {
      return { success: false, error: 'Browser not launched. Call start_qa_session first.' };
    }
    if (!session.getActiveSession()) {
      return { success: false, error: 'No active QA session. Call start_qa_session first.' };
    }

    await page.goto(input.url, { waitUntil: 'domcontentloaded' });
    const finalUrl = page.url();
    const title = await page.title();
    session.recordNavigation(finalUrl, title);
    return { success: true, url: finalUrl, title };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error({ err }, 'navigate failed');
    return { success: false, error: message };
  }
}
