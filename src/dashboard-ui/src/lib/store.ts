import { create } from 'zustand';
import type { Issue, Observation, QASession, ServerEvent, SessionStats, TimelineItem } from './types';

type CurrentAction = {
  actionId?: string;
  tool: string;
  input: unknown;
  startedAt: number;
} | null;

type Preview = { base64: string; mimeType: string; timestamp: number } | null;

type ReportPath = { json: string; markdown: string } | null;

type DashboardState = {
  connected: boolean;
  session: QASession | null;
  sessionEnded: boolean;
  currentAction: CurrentAction;
  timeline: TimelineItem[];
  issues: Issue[];
  observations: Observation[];
  stats: SessionStats;
  pagesVisited: string[];
  preview: Preview;
  lastReportPath: ReportPath;

  setConnected: (c: boolean) => void;
  hydrate: (session: QASession | null) => void;
  apply: (event: ServerEvent) => void;
  clearSession: () => void;
};

const emptyStats: SessionStats = { totalClicks: 0, totalNavigations: 0, totalScreenshots: 0 };

const MAX_TIMELINE = 500;
const pushTimeline = (t: TimelineItem[], next: TimelineItem): TimelineItem[] => {
  const out = [...t, next];
  return out.length > MAX_TIMELINE ? out.slice(-MAX_TIMELINE) : out;
};

const isSuccess = (result: unknown): boolean | undefined => {
  if (result && typeof result === 'object' && 'success' in result) {
    return (result as { success: boolean }).success === true;
  }
  return undefined;
};

export const useStore = create<DashboardState>((set, get) => ({
  connected: false,
  session: null,
  sessionEnded: false,
  currentAction: null,
  timeline: [],
  issues: [],
  observations: [],
  stats: emptyStats,
  pagesVisited: [],
  preview: null,
  lastReportPath: null,

  setConnected: (c) => set({ connected: c }),

  clearSession: () =>
    set({
      session: null,
      sessionEnded: false,
      currentAction: null,
      timeline: [],
      issues: [],
      observations: [],
      stats: emptyStats,
      pagesVisited: [],
      preview: null,
      lastReportPath: null,
    }),

  hydrate: (session) => {
    if (!session) {
      get().clearSession();
      return;
    }
    set({
      session,
      sessionEnded: typeof session.endedAt === 'number',
      timeline: [
        {
          kind: 'session',
          phase: 'started',
          timestamp: session.startedAt,
        },
      ],
      issues: session.issues,
      observations: session.observations,
      stats: session.stats,
      pagesVisited: session.pagesVisited,
    });
  },

  apply: (event) => {
    switch (event.type) {
      case 'session:snapshot': {
        get().hydrate(event.payload.session);
        return;
      }
      case 'session:started': {
        const { sessionId, url, startedAt, goals } = event.payload;
        const s: QASession = {
          id: sessionId,
          startedAt,
          targetUrl: url,
          pagesVisited: [url],
          issues: [],
          observations: [],
          lastActionTimestamp: startedAt,
          stats: emptyStats,
          ...(goals && { goals }),
        };
        set({
          session: s,
          sessionEnded: false,
          currentAction: null,
          timeline: [{ kind: 'session', phase: 'started', timestamp: startedAt }],
          issues: [],
          observations: [],
          stats: emptyStats,
          pagesVisited: [url],
          preview: null,
          lastReportPath: null,
        });
        return;
      }
      case 'session:ended': {
        const { reportPath } = event.payload;
        set((state) => ({
          sessionEnded: true,
          lastReportPath: reportPath,
          timeline: pushTimeline(state.timeline, {
            kind: 'session',
            phase: 'ended',
            timestamp: Date.now(),
          }),
          session: state.session ? { ...state.session, endedAt: Date.now() } : null,
        }));
        return;
      }
      case 'action:executing': {
        const { actionId, tool, input, timestamp } = event.payload;
        set((state) => ({
          currentAction: { ...(actionId && { actionId }), tool, input, startedAt: timestamp },
          timeline: pushTimeline(state.timeline, {
            kind: 'action',
            id: actionId ?? `${tool}-${timestamp}`,
            tool,
            input,
            startedAt: timestamp,
            status: 'running',
          }),
        }));
        return;
      }
      case 'action:completed': {
        const { actionId, tool, result, durationMs } = event.payload;
        // Match on actionId when the server sends one; two calls of the same
        // tool running at once used to both be marked done by the first finish.
        const matches = (t: TimelineItem): boolean =>
          t.kind === 'action' &&
          t.status === 'running' &&
          (actionId ? t.id === actionId : t.tool === tool);
        set((state) => {
          const timeline = state.timeline.map((t) => {
            if (t.kind === 'action' && matches(t)) {
              return {
                ...t,
                status: 'done' as const,
                result,
                durationMs,
                success: isSuccess(result),
              };
            }
            return t;
          });
          const cur = state.currentAction;
          const finished = cur && (actionId && cur.actionId ? cur.actionId === actionId : cur.tool === tool);
          const nextCurrent = finished ? null : cur;
          return { currentAction: nextCurrent, timeline };
        });
        return;
      }
      case 'issue:logged': {
        const { issue } = event.payload;
        set((state) => ({
          issues: [...state.issues, issue],
          timeline: pushTimeline(state.timeline, {
            kind: 'issue',
            id: issue.id,
            severity: issue.severity,
            title: issue.title,
            timestamp: issue.loggedAt,
          }),
        }));
        return;
      }
      case 'observation:logged': {
        const { observation } = event.payload;
        set((state) => ({
          observations: [...state.observations, observation],
          timeline: pushTimeline(state.timeline, {
            kind: 'observation',
            id: observation.id,
            note: observation.note,
            ...(observation.tag && { tag: observation.tag }),
            timestamp: observation.loggedAt,
          }),
        }));
        return;
      }
      case 'screenshot:captured': {
        const { path, reason, timestamp } = event.payload;
        set((state) => ({
          timeline: pushTimeline(state.timeline, {
            kind: 'screenshot',
            path,
            reason,
            timestamp,
          }),
        }));
        return;
      }
      case 'page:changed': {
        const { url, title, timestamp } = event.payload;
        set((state) => ({
          timeline: pushTimeline(state.timeline, {
            kind: 'navigation',
            url,
            title,
            timestamp,
          }),
        }));
        return;
      }
      case 'preview:frame': {
        const { base64, mimeType, timestamp } = event.payload;
        set({ preview: { base64, mimeType, timestamp } });
        return;
      }
      case 'stats:updated': {
        const { stats, pagesVisited } = event.payload;
        set({ stats, pagesVisited });
        return;
      }
    }
  },
}));
