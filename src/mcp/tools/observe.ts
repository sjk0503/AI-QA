import { z } from 'zod';
import * as browser from '../../browser/controller.js';
import * as screenshot from '../../browser/screenshot.js';
import * as snapshot from '../../browser/snapshot.js';
import * as session from '../../session/manager.js';
import { logger } from '../../logger.js';

type ObservePageResult =
  | {
      success: true;
      url: string;
      title: string;
      interactiveElements: snapshot.InteractiveElement[];
      visibleText: string;
    }
  | { success: false; error: string };

export async function observePage(): Promise<ObservePageResult> {
  try {
    if (!session.getActiveSession()) {
      return { success: false, error: 'No active QA session. Call start_qa_session first.' };
    }
    const page = browser.getCurrentPage();
    if (!page) {
      return { success: false, error: 'Browser not launched. Call start_qa_session first.' };
    }

    const [interactiveElements, visibleText, title] = await Promise.all([
      snapshot.captureAccessibilitySnapshot(page),
      snapshot.captureVisibleText(page),
      page.title(),
    ]);

    return {
      success: true,
      url: page.url(),
      title,
      interactiveElements,
      visibleText,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error({ err }, 'observe_page failed');
    return { success: false, error: message };
  }
}

export const captureScreenshotShape = {
  reason: z
    .string()
    .min(1)
    .describe(
      'Why this screenshot is needed. Only valid uses: (a) visual verification when DOM text is not enough (layout breakage, overlay/z-index bugs, rendering glitches, image content), (b) evidence for log_issue, (c) final proof before end_qa_session. DO NOT use as a general "let me see the page" - observe_page is cheaper and usually sufficient. If your reason is "just checking", skip this tool.',
    ),
  fullPage: z
    .boolean()
    .optional()
    .describe('Capture the entire scrollable page instead of just the viewport (default false).'),
  includeBase64: z
    .boolean()
    .optional()
    .describe(
      'Include base64-encoded image bytes in the response. Default false to save tokens - the path is always returned and the image is always saved to disk.',
    ),
};

const captureScreenshotInput = z.object(captureScreenshotShape);
export type CaptureScreenshotInput = z.infer<typeof captureScreenshotInput>;

type CaptureScreenshotResult =
  | {
      success: true;
      path: string;
      reason: string;
      bytes: number;
      base64?: string;
    }
  | { success: false; error: string };

export async function captureScreenshot(
  input: CaptureScreenshotInput,
): Promise<CaptureScreenshotResult> {
  try {
    const active = session.getActiveSession();
    if (!active) {
      return { success: false, error: 'No active QA session. Call start_qa_session first.' };
    }
    const page = browser.getCurrentPage();
    if (!page) {
      return { success: false, error: 'Browser not launched. Call start_qa_session first.' };
    }

    const shot = await screenshot.captureScreenshot(page, active.id, {
      fullPage: input.fullPage ?? false,
      includeBase64: input.includeBase64 ?? false,
    });
    session.recordScreenshot(shot.path, input.reason);

    const result: CaptureScreenshotResult = {
      success: true,
      path: shot.path,
      reason: input.reason,
      bytes: shot.bytes,
    };
    if (shot.base64) result.base64 = shot.base64;
    return result;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error({ err }, 'capture_screenshot failed');
    return { success: false, error: message };
  }
}

export const getConsoleLogsShape = {
  since_last_action: z
    .boolean()
    .optional()
    .describe(
      'If true (default), only return logs since the last click/fill/navigate. If false, return all logs accumulated this session.',
    ),
  level: z
    .enum(['error', 'warn', 'all'])
    .optional()
    .describe(
      'Severity filter. "error" = errors + page errors. "warn" = warn + error + pageerror. "all" = everything (default).',
    ),
};

const getConsoleLogsInput = z.object(getConsoleLogsShape);
export type GetConsoleLogsInput = z.infer<typeof getConsoleLogsInput>;

type GetConsoleLogsResult =
  | { success: true; logs: snapshot.ConsoleLogEvent[]; since: number }
  | { success: false; error: string };

export async function getConsoleLogs(input: GetConsoleLogsInput): Promise<GetConsoleLogsResult> {
  try {
    if (!session.getActiveSession()) {
      return { success: false, error: 'No active QA session. Call start_qa_session first.' };
    }
    const page = browser.getCurrentPage();
    if (!page) {
      return { success: false, error: 'Browser not launched. Call start_qa_session first.' };
    }

    const sinceLastAction = input.since_last_action ?? true;
    const since = sinceLastAction ? session.getLastActionTimestamp() : 0;

    let logs = snapshot.captureConsoleLogs(page, since);
    const level = input.level ?? 'all';
    if (level === 'error') {
      logs = logs.filter((l) => l.level === 'error' || l.level === 'pageerror');
    } else if (level === 'warn') {
      logs = logs.filter(
        (l) => l.level === 'warn' || l.level === 'error' || l.level === 'pageerror',
      );
    }

    return { success: true, logs, since };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error({ err }, 'get_console_logs failed');
    return { success: false, error: message };
  }
}

export const getNetworkErrorsShape = {
  since_last_action: z
    .boolean()
    .optional()
    .describe(
      'If true (default), only return errors since the last click/fill/navigate. If false, return every 4xx/5xx/failed request this session.',
    ),
};

const getNetworkErrorsInput = z.object(getNetworkErrorsShape);
export type GetNetworkErrorsInput = z.infer<typeof getNetworkErrorsInput>;

type GetNetworkErrorsResult =
  | { success: true; errors: snapshot.NetworkErrorEvent[]; since: number }
  | { success: false; error: string };

export async function getNetworkErrors(
  input: GetNetworkErrorsInput,
): Promise<GetNetworkErrorsResult> {
  try {
    if (!session.getActiveSession()) {
      return { success: false, error: 'No active QA session. Call start_qa_session first.' };
    }
    const page = browser.getCurrentPage();
    if (!page) {
      return { success: false, error: 'Browser not launched. Call start_qa_session first.' };
    }

    const sinceLastAction = input.since_last_action ?? true;
    const since = sinceLastAction ? session.getLastActionTimestamp() : 0;
    const errors = snapshot.captureNetworkErrors(page, since);

    return { success: true, errors, since };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error({ err }, 'get_network_errors failed');
    return { success: false, error: message };
  }
}
