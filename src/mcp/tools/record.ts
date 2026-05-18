import { z } from 'zod';
import * as browser from '../../browser/controller.js';
import * as screenshot from '../../browser/screenshot.js';
import * as snapshot from '../../browser/snapshot.js';
import * as session from '../../session/manager.js';
import { logger } from '../../logger.js';

export const logIssueShape = {
  severity: z
    .enum(['critical', 'major', 'minor'])
    .describe(
      'Severity tier. Rules: "critical" = data loss / 500 / crash / login or payment blocked / page unreachable. "major" = feature broken / console errors / parse failure / UX blocker. "minor" = slow (>5s) / typo / cosmetic / warning toast. When unsure, pick "major" — never inflate severity arbitrarily.',
    ),
  title: z
    .string()
    .min(1)
    .describe('One-line headline. Becomes the heading in the report. Keep under 80 chars.'),
  description: z
    .string()
    .min(1)
    .describe(
      'Full explanation in the format: observed vs expected, why it matters. Be specific about what you saw in the DOM / console / network.',
    ),
  location: z
    .string()
    .optional()
    .describe(
      'Where the issue occurred - URL, route, feature, or component path. Defaults to the current page URL.',
    ),
  reproduction_steps: z
    .array(z.string())
    .optional()
    .describe('Ordered list of steps a human can follow to reproduce the issue.'),
  attach_screenshot: z
    .boolean()
    .optional()
    .describe(
      'Auto-capture and attach a screenshot of the current page (default true). Path is recorded on the issue for the report.',
    ),
};

const logIssueInput = z.object(logIssueShape);
export type LogIssueInput = z.infer<typeof logIssueInput>;

type LogIssueResult =
  | { success: true; issueId: string; screenshotPath?: string }
  | { success: false; error: string };

export async function logIssue(input: LogIssueInput): Promise<LogIssueResult> {
  try {
    const active = session.getActiveSession();
    if (!active) {
      return { success: false, error: 'No active QA session. Call start_qa_session first.' };
    }
    const page = browser.getCurrentPage();
    if (!page) {
      return { success: false, error: 'Browser not launched. Call start_qa_session first.' };
    }

    const attach = input.attach_screenshot ?? true;
    let screenshotPath: string | undefined;
    if (attach) {
      try {
        const shot = await screenshot.captureScreenshot(page, active.id, { fullPage: false });
        screenshotPath = shot.path;
        session.recordScreenshot(shot.path, `log_issue: ${input.title}`);
      } catch (err) {
        logger.warn({ err }, 'auto-screenshot for log_issue failed; continuing without it');
      }
    }

    const since = session.getLastActionTimestamp();
    const consoleLogsAtTime = snapshot.captureConsoleLogs(page, since);
    const networkErrorsAtTime = snapshot.captureNetworkErrors(page, since);

    const payload: Parameters<typeof session.addIssue>[0] = {
      severity: input.severity,
      title: input.title,
      description: input.description,
      location: input.location ?? page.url(),
      reproductionSteps: input.reproduction_steps ?? [],
    };
    if (screenshotPath) payload.screenshotPath = screenshotPath;
    if (consoleLogsAtTime.length > 0) payload.consoleLogsAtTime = consoleLogsAtTime;
    if (networkErrorsAtTime.length > 0) payload.networkErrorsAtTime = networkErrorsAtTime;

    const issue = await session.addIssue(payload);

    const result: LogIssueResult = { success: true, issueId: issue.id };
    if (screenshotPath) result.screenshotPath = screenshotPath;
    return result;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error({ err }, 'log_issue failed');
    return { success: false, error: message };
  }
}

export const logObservationShape = {
  note: z
    .string()
    .min(1)
    .describe(
      'What you observed. Not a bug - use this for UX concerns, performance notes, improvement suggestions, or anything worth remembering.',
    ),
  tag: z
    .string()
    .optional()
    .describe('Optional short label for grouping in the report (e.g. "perf", "ux", "suggestion").'),
};

const logObservationInput = z.object(logObservationShape);
export type LogObservationInput = z.infer<typeof logObservationInput>;

type LogObservationResult =
  | { success: true; observationId: string }
  | { success: false; error: string };

export async function logObservation(
  input: LogObservationInput,
): Promise<LogObservationResult> {
  try {
    if (!session.getActiveSession()) {
      return { success: false, error: 'No active QA session. Call start_qa_session first.' };
    }
    const payload: Parameters<typeof session.addObservation>[0] = { note: input.note };
    if (input.tag) payload.tag = input.tag;
    const obs = await session.addObservation(payload);
    return { success: true, observationId: obs.id };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error({ err }, 'log_observation failed');
    return { success: false, error: message };
  }
}
