import { randomUUID } from 'node:crypto';
import type { ConsoleLogEvent, NetworkErrorEvent } from '../browser/snapshot.js';
import * as events from './events.js';
import * as storage from './storage.js';

export type IssueSeverity = 'critical' | 'major' | 'minor';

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

let active: QASession | null = null;

export function createSession(params: { targetUrl: string; goals?: string }): QASession {
  const now = Date.now();
  const next: QASession = {
    id: `qa_${randomUUID().slice(0, 8)}`,
    startedAt: now,
    targetUrl: params.targetUrl,
    pagesVisited: [params.targetUrl],
    issues: [],
    observations: [],
    lastActionTimestamp: now,
    stats: { totalClicks: 0, totalNavigations: 0, totalScreenshots: 0 },
  };
  if (params.goals) next.goals = params.goals;
  active = next;
  events.emit('session:started', {
    sessionId: next.id,
    url: next.targetUrl,
    startedAt: next.startedAt,
    ...(next.goals && { goals: next.goals }),
  });
  return active;
}

const emitStats = (s: QASession): void => {
  events.emit('stats:updated', {
    sessionId: s.id,
    stats: { ...s.stats },
    pagesVisited: [...s.pagesVisited],
  });
};

export function getActiveSession(): QASession | null {
  return active;
}

export function requireActiveSession(): QASession {
  if (!active) throw new Error('No active QA session. Call start_qa_session first.');
  return active;
}

export function getLastActionTimestamp(): number {
  return active?.lastActionTimestamp ?? 0;
}

const bumpAction = (s: QASession): void => {
  s.lastActionTimestamp = Date.now();
};

export function recordClick(): void {
  const s = requireActiveSession();
  bumpAction(s);
  s.stats.totalClicks += 1;
  emitStats(s);
}

export function recordFill(): void {
  const s = requireActiveSession();
  bumpAction(s);
}

export function recordNavigation(url: string, title?: string): void {
  const s = requireActiveSession();
  bumpAction(s);
  s.stats.totalNavigations += 1;
  const last = s.pagesVisited[s.pagesVisited.length - 1];
  if (last !== url) s.pagesVisited.push(url);
  emitStats(s);
  events.emit('page:changed', {
    url,
    title: title ?? '',
    timestamp: Date.now(),
  });
}

export function recordScreenshot(path: string, reason: string): void {
  const s = requireActiveSession();
  s.stats.totalScreenshots += 1;
  emitStats(s);
  events.emit('screenshot:captured', { path, reason, timestamp: Date.now() });
}

type NewIssue = Omit<Issue, 'id' | 'loggedAt'>;

export async function addIssue(input: NewIssue): Promise<Issue> {
  const s = requireActiveSession();
  const issue: Issue = {
    id: `iss_${randomUUID().slice(0, 8)}`,
    loggedAt: Date.now(),
    ...input,
  };
  s.issues.push(issue);
  await storage.writeStateSnapshot(s);
  events.emit('issue:logged', { issue });
  return issue;
}

type NewObservation = Omit<Observation, 'id' | 'loggedAt'>;

export async function addObservation(input: NewObservation): Promise<Observation> {
  const s = requireActiveSession();
  const obs: Observation = {
    id: `obs_${randomUUID().slice(0, 8)}`,
    loggedAt: Date.now(),
    ...input,
  };
  s.observations.push(obs);
  await storage.writeStateSnapshot(s);
  events.emit('observation:logged', { observation: obs });
  return obs;
}

export async function endSession(summary?: string): Promise<QASession | null> {
  if (!active) return null;
  active.endedAt = Date.now();
  if (summary) active.summary = summary;
  await storage.writeStateSnapshot(active);
  const ended = active;
  active = null;
  return ended;
}
