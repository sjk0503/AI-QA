import { z } from 'zod';
import * as browser from '../../browser/controller.js';
import * as snapshot from '../../browser/snapshot.js';
import * as preview from '../../dashboard/preview.js';
import * as events from '../../session/events.js';
import * as session from '../../session/manager.js';
import * as storage from '../../session/storage.js';
import * as report from '../../session/report.js';
import { logger } from '../../logger.js';
import { qaUrl } from './url.js';

export const startQaSessionShape = {
  url: qaUrl('Target URL to open (e.g. http://localhost:3000). http, https or file only.'),
  goals: z.string().optional().describe('Optional QA goal description in plain English.'),
};

const startQaSessionInput = z.object(startQaSessionShape);
export type StartQaSessionInput = z.infer<typeof startQaSessionInput>;

type StartQaSessionResult =
  | {
      success: true;
      sessionId: string;
      sessionDir: string;
      initialSnapshot: {
        url: string;
        title: string;
        interactiveElements: snapshot.InteractiveElement[];
        visibleText: string;
      };
    }
  | { success: false; error: string };

export async function startQaSession(input: StartQaSessionInput): Promise<StartQaSessionResult> {
  // One session at a time. Starting over an active one used to drop it
  // silently: no report, and its console logs bled into the new session.
  const current = session.getActiveSession();
  if (current) {
    return {
      success: false,
      error: `A QA session is already active (${current.id}, ${current.targetUrl}). Call end_qa_session first, or keep using it.`,
    };
  }
  try {
    const page = await browser.launch();
    snapshot.attachListeners(page);

    await browser.navigate(input.url);

    const qa = session.createSession({
      targetUrl: input.url,
      ...(input.goals && { goals: input.goals }),
    });
    await storage.ensureSessionDirs(qa.id);
    await storage.writeStateSnapshot(qa);

    const [interactiveElements, visibleText, title] = await Promise.all([
      snapshot.captureAccessibilitySnapshot(page),
      snapshot.captureVisibleText(page),
      page.title(),
    ]);

    preview.startPreviewLoop();

    logger.info({ sessionId: qa.id, url: input.url }, 'qa session started');

    return {
      success: true,
      sessionId: qa.id,
      sessionDir: storage.getSessionDir(qa.id),
      initialSnapshot: {
        url: page.url(),
        title,
        interactiveElements,
        visibleText,
      },
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error({ err }, 'start_qa_session failed');
    // e.g. the dev server isn't up yet: don't leave an idle Chromium window behind.
    preview.stopPreviewLoop();
    try {
      const half = await session.endSession(`(start_qa_session failed: ${message})`);
      if (half) {
        const reportPath = await report.generateReport(half);
        events.emit('session:ended', { sessionId: half.id, reportPath });
      }
    } catch (wrapErr) {
      logger.warn({ err: wrapErr }, 'could not wrap up the half-started session');
    }
    await browser.close().catch(() => undefined);
    return { success: false, error: message };
  }
}

export const endQaSessionShape = {
  summary: z
    .string()
    .optional()
    .describe(
      'Optional high-level summary from the AI about what was tested and what the verdict is. Shown at the top of the report.',
    ),
};

const endQaSessionInput = z.object(endQaSessionShape);
export type EndQaSessionInput = z.infer<typeof endQaSessionInput>;

type EndQaSessionResult =
  | {
      success: true;
      sessionId: string;
      reportPath: report.ReportPaths;
      summary: report.ReportSummary;
    }
  | { success: false; error: string };

export async function endQaSession(input: EndQaSessionInput): Promise<EndQaSessionResult> {
  try {
    const active = session.getActiveSession();
    if (!active) {
      return { success: false, error: 'No active QA session.' };
    }

    preview.stopPreviewLoop();

    const ended = await session.endSession(input.summary);
    if (!ended) {
      return { success: false, error: 'Session state was lost before end could complete.' };
    }

    const reportPaths = await report.generateReport(ended);
    const summary = report.computeSummary(ended);

    await browser.close();

    events.emit('session:ended', { sessionId: ended.id, reportPath: reportPaths });

    logger.info(
      { sessionId: ended.id, totalIssues: summary.totalIssues },
      'qa session ended, report written',
    );

    return {
      success: true,
      sessionId: ended.id,
      reportPath: reportPaths,
      summary,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error({ err }, 'end_qa_session failed');
    return { success: false, error: message };
  }
}
