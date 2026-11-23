import { randomUUID } from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { logger } from '../logger.js';
import * as events from '../session/events.js';
import { VERSION } from '../version.js';
import {
  clickAndVerify,
  clickAndVerifyShape,
  fillInput,
  fillInputShape,
  navigate,
  navigateShape,
  scrollPage,
  scrollPageShape,
  uploadFile,
  uploadFileShape,
} from './tools/interact.js';
import {
  captureScreenshot,
  captureScreenshotShape,
  getConsoleLogs,
  getConsoleLogsShape,
  getNetworkErrors,
  getNetworkErrorsShape,
  observePage,
} from './tools/observe.js';
import { logIssue, logIssueShape, logObservation, logObservationShape } from './tools/record.js';
import {
  endQaSession,
  endQaSessionShape,
  startQaSession,
  startQaSessionShape,
} from './tools/session.js';

const isFailure = (result: unknown): boolean =>
  typeof result === 'object' && result !== null && (result as { success?: unknown }).success === false;

const toContent = (result: unknown) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }],
  ...(isFailure(result) && { isError: true }),
});

type ToolHandler<Args> = (args: Args) => Promise<unknown>;

// Wrap every tool so action:executing / action:completed fire around its
// invocation. The dashboard timeline is driven by these events - if a tool
// is registered without the wrapper, it is invisible on the UI even though
// it still works functionally. A handler that throws still emits
// action:completed (as a failure), so the dashboard never stays on "running".
const withEvents = <Args>(name: string, handler: ToolHandler<Args>) =>
  async (args: Args) => {
    const actionId = randomUUID();
    const started = Date.now();
    events.emit('action:executing', { actionId, tool: name, input: args, timestamp: started });
    let result: unknown;
    try {
      result = await handler(args);
    } catch (err) {
      logger.error({ err, tool: name }, 'tool handler threw');
      result = { success: false, error: err instanceof Error ? err.message : String(err) };
    }
    events.emit('action:completed', {
      actionId,
      tool: name,
      result,
      durationMs: Date.now() - started,
      timestamp: Date.now(),
    });
    return toContent(result);
  };

export async function startMcpServer(): Promise<McpServer> {
  const server = new McpServer({ name: 'ai-qa', version: VERSION });

  server.registerTool(
    'start_qa_session',
    {
      description:
        'Open a headed Chromium browser, navigate to the target URL, and start a new QA session. A session directory is created at ~/.ai-qa/sessions/<id>/ for screenshots and reports. MUST be called before any other ai-qa tool. STANDARD FLOW: start_qa_session → (loop: observe_page → act → observe_page → get_console_logs on error → log_issue if broken) → end_qa_session. Always pair interactions with observe_page to orient yourself - never click blind.',
      inputSchema: startQaSessionShape,
    },
    withEvents('start_qa_session', startQaSession),
  );

  server.registerTool(
    'observe_page',
    {
      description:
        'Return a compact snapshot of the current page: URL, title, interactive elements (role + name + Playwright selector hint + inViewport flag), and visible text. Elements with inViewport:false are in the DOM but outside the current viewport - use scroll_page to reach them. Lazy-loaded content will not appear until you scroll; re-call observe_page after each scroll. Call between every action to orient yourself.',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    withEvents('observe_page', () => observePage()),
  );

  server.registerTool(
    'click_and_verify',
    {
      description:
        'Click an element, wait, then return a before/after diff (URL / title / DOM hash / new console logs since click / new network errors since click). The tool does NOT judge whether the expectation was met - it returns raw data for the caller to interpret.',
      inputSchema: clickAndVerifyShape,
    },
    withEvents('click_and_verify', clickAndVerify),
  );

  server.registerTool(
    'fill_input',
    {
      description:
        'Clear and fill a form field (input / textarea / contenteditable). Fires proper input events so frameworks detect the change. Returns before/after URL+title.',
      inputSchema: fillInputShape,
    },
    withEvents('fill_input', fillInput),
  );

  server.registerTool(
    'navigate',
    {
      description:
        'Navigate the active page to a new URL inside the current QA session. Records the URL in pagesVisited.',
      inputSchema: navigateShape,
    },
    withEvents('navigate', navigate),
  );

  server.registerTool(
    'upload_file',
    {
      description:
        'Attach a file (or multiple files) to an <input type="file"> on the current page using Playwright setInputFiles. Bypasses the OS file-chooser dialog, which AI cannot drive directly. Returns before/after state + any new console/network errors so the caller can judge whether parsing succeeded.',
      inputSchema: uploadFileShape,
    },
    withEvents('upload_file', uploadFile),
  );

  server.registerTool(
    'scroll_page',
    {
      description:
        'Scroll the current page. Use this to (a) reach interactive elements that observe_page reports as inViewport:false, (b) trigger lazy-loaded or infinite-scroll content so a follow-up observe_page will see the newly appeared elements, (c) get to the bottom before end_qa_session to confirm the whole page renders. After scrolling, call observe_page again to see what became visible. Default target is "bottom" when no args given.',
      inputSchema: scrollPageShape,
    },
    withEvents('scroll_page', scrollPage),
  );

  server.registerTool(
    'capture_screenshot',
    {
      description:
        'Save a PNG screenshot of the current page to the session directory and return its absolute path. Always saved to disk; base64 bytes are returned only when explicitly requested (token-heavy).',
      inputSchema: captureScreenshotShape,
    },
    withEvents('capture_screenshot', captureScreenshot),
  );

  server.registerTool(
    'get_console_logs',
    {
      description:
        'Return browser console log events. By default, only logs since the last click/fill/navigate - call right after an action to see what it produced.',
      inputSchema: getConsoleLogsShape,
      annotations: { readOnlyHint: true },
    },
    withEvents('get_console_logs', getConsoleLogs),
  );

  server.registerTool(
    'get_network_errors',
    {
      description:
        'Return 4xx/5xx responses and failed requests. By default, only errors since the last click/fill/navigate.',
      inputSchema: getNetworkErrorsShape,
      annotations: { readOnlyHint: true },
    },
    withEvents('get_network_errors', getNetworkErrors),
  );

  server.registerTool(
    'log_issue',
    {
      description:
        'Record a bug or defect discovered during QA. Auto-attaches a screenshot and the console/network context from the most recent action. Persisted to disk immediately.',
      inputSchema: logIssueShape,
    },
    withEvents('log_issue', logIssue),
  );

  server.registerTool(
    'log_observation',
    {
      description:
        'Record a non-bug note (UX concern, performance observation, suggestion). Persisted to disk immediately.',
      inputSchema: logObservationShape,
    },
    withEvents('log_observation', logObservation),
  );

  server.registerTool(
    'end_qa_session',
    {
      description:
        'Finalize the session: write report.json + report.md to the session directory, close the browser, and clear active session state. Returns the report paths and a summary.',
      inputSchema: endQaSessionShape,
    },
    withEvents('end_qa_session', endQaSession),
  );

  const transport = new StdioServerTransport();
  await server.connect(transport);
  logger.info('ai-qa MCP server connected (stdio)');
  return server;
}
