import { EventEmitter } from 'node:events';
import type { Issue, Observation, QASession, SessionStats } from './manager.js';

export type SessionStartedPayload = {
  sessionId: string;
  url: string;
  startedAt: number;
  goals?: string;
};

export type SessionEndedPayload = {
  sessionId: string;
  reportPath: { json: string; markdown: string };
};

export type ActionExecutingPayload = {
  /** Pairs this event with its action:completed, even when the same tool runs twice at once. */
  actionId: string;
  tool: string;
  input: unknown;
  timestamp: number;
};

export type ActionCompletedPayload = {
  actionId: string;
  tool: string;
  result: unknown;
  durationMs: number;
  timestamp: number;
};

export type IssueLoggedPayload = { issue: Issue };
export type ObservationLoggedPayload = { observation: Observation };

export type ScreenshotCapturedPayload = {
  path: string;
  reason: string;
  timestamp: number;
};

export type PageChangedPayload = {
  url: string;
  title: string;
  timestamp: number;
};

export type PreviewFramePayload = {
  base64: string;
  mimeType: string;
  timestamp: number;
};

export type StatsUpdatedPayload = {
  sessionId: string;
  stats: SessionStats;
  pagesVisited: string[];
};

export type SessionSnapshotPayload = { session: QASession | null };

export type SessionEvent =
  | { type: 'session:started'; payload: SessionStartedPayload }
  | { type: 'session:ended'; payload: SessionEndedPayload }
  | { type: 'action:executing'; payload: ActionExecutingPayload }
  | { type: 'action:completed'; payload: ActionCompletedPayload }
  | { type: 'issue:logged'; payload: IssueLoggedPayload }
  | { type: 'observation:logged'; payload: ObservationLoggedPayload }
  | { type: 'screenshot:captured'; payload: ScreenshotCapturedPayload }
  | { type: 'page:changed'; payload: PageChangedPayload }
  | { type: 'preview:frame'; payload: PreviewFramePayload }
  | { type: 'stats:updated'; payload: StatsUpdatedPayload }
  | { type: 'session:snapshot'; payload: SessionSnapshotPayload };

export type SessionEventType = SessionEvent['type'];

export type PayloadOf<T extends SessionEventType> = Extract<SessionEvent, { type: T }>['payload'];

const emitter = new EventEmitter();
// EventEmitter's default maxListeners (10) is too low: every WS client + the
// preview loop + the MCP tool wrapper all listen. Bumping avoids warn spam.
emitter.setMaxListeners(50);

export const WILDCARD = '*' as const;

export function emit<T extends SessionEventType>(type: T, payload: PayloadOf<T>): void {
  const event: SessionEvent = { type, payload } as SessionEvent;
  emitter.emit(type, payload);
  emitter.emit(WILDCARD, event);
}

export function on<T extends SessionEventType>(
  type: T,
  listener: (payload: PayloadOf<T>) => void,
): () => void {
  emitter.on(type, listener as (...args: unknown[]) => void);
  return () => emitter.off(type, listener as (...args: unknown[]) => void);
}

export function onAny(listener: (event: SessionEvent) => void): () => void {
  emitter.on(WILDCARD, listener as (...args: unknown[]) => void);
  return () => emitter.off(WILDCARD, listener as (...args: unknown[]) => void);
}
