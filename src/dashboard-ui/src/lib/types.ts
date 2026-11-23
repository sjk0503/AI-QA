export type IssueSeverity = 'critical' | 'major' | 'minor';

export type ConsoleLogEvent = {
  timestamp: number;
  level: string;
  text: string;
  stack?: string;
};

export type NetworkErrorEvent = {
  timestamp: number;
  url: string;
  status: number;
  statusText: string;
  method: string;
};

export type Issue = {
  id: string;
  severity: IssueSeverity;
  title: string;
  description: string;
  location: string;
  reproductionSteps: string[];
  screenshotPath?: string;
  consoleLogsAtTime?: ConsoleLogEvent[];
  networkErrorsAtTime?: NetworkErrorEvent[];
  loggedAt: number;
};

export type Observation = {
  id: string;
  note: string;
  tag?: string;
  loggedAt: number;
};

export type SessionStats = {
  totalClicks: number;
  totalNavigations: number;
  totalScreenshots: number;
};

export type QASession = {
  id: string;
  startedAt: number;
  endedAt?: number;
  targetUrl: string;
  goals?: string;
  summary?: string;
  pagesVisited: string[];
  issues: Issue[];
  observations: Observation[];
  lastActionTimestamp: number;
  stats: SessionStats;
};

export type ServerEvent =
  | { type: 'session:started'; payload: { sessionId: string; url: string; startedAt: number; goals?: string } }
  | { type: 'session:ended'; payload: { sessionId: string; reportPath: { json: string; markdown: string } } }
  | { type: 'session:snapshot'; payload: { session: QASession | null } }
  | { type: 'action:executing'; payload: { actionId?: string; tool: string; input: unknown; timestamp: number } }
  | { type: 'action:completed'; payload: { actionId?: string; tool: string; result: unknown; durationMs: number; timestamp: number } }
  | { type: 'issue:logged'; payload: { issue: Issue } }
  | { type: 'observation:logged'; payload: { observation: Observation } }
  | { type: 'screenshot:captured'; payload: { path: string; reason: string; timestamp: number } }
  | { type: 'page:changed'; payload: { url: string; title: string; timestamp: number } }
  | { type: 'preview:frame'; payload: { base64: string; mimeType: string; timestamp: number } }
  | { type: 'stats:updated'; payload: { sessionId: string; stats: SessionStats; pagesVisited: string[] } };

export type TimelineItem =
  | { kind: 'action'; id: string; tool: string; input: unknown; result?: unknown; startedAt: number; durationMs?: number; status: 'running' | 'done'; success?: boolean }
  | { kind: 'issue'; id: string; severity: IssueSeverity; title: string; timestamp: number }
  | { kind: 'observation'; id: string; note: string; tag?: string; timestamp: number }
  | { kind: 'navigation'; url: string; title: string; timestamp: number }
  | { kind: 'screenshot'; path: string; reason: string; timestamp: number }
  | { kind: 'session'; phase: 'started' | 'ended'; timestamp: number };
