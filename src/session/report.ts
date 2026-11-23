import path from 'node:path';
import type { Issue, IssueSeverity, QASession } from './manager.js';
import * as storage from './storage.js';

export type ReportPaths = { json: string; markdown: string };

export type ReportSummary = {
  totalIssues: number;
  bySeverity: Record<IssueSeverity, number>;
  duration: string;
  pagesVisited: number;
};

export function computeSummary(session: QASession): ReportSummary {
  const bySeverity: Record<IssueSeverity, number> = { critical: 0, major: 0, minor: 0 };
  for (const i of session.issues) bySeverity[i.severity] += 1;
  const end = session.endedAt ?? Date.now();
  return {
    totalIssues: session.issues.length,
    bySeverity,
    duration: formatDuration(end - session.startedAt),
    pagesVisited: session.pagesVisited.length,
  };
}

const formatDuration = (ms: number): string => {
  const sec = Math.floor(ms / 1000);
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m > 0 ? `${m}m ${s}s` : `${s}s`;
};

const iso = (ms: number): string => new Date(ms).toISOString();

/**
 * A code fence longer than any backtick run inside `lines`. Console text comes
 * from the page under test; a log line containing ``` used to close the block
 * early and spill the rest into the report as live Markdown.
 */
export const fenceFor = (lines: string[]): string => {
  let longest = 0;
  for (const line of lines) {
    for (const run of line.match(/`+/g) ?? []) longest = Math.max(longest, run.length);
  }
  return '`'.repeat(Math.max(3, longest + 1));
};

const pushCodeBlock = (L: string[], lines: string[]): void => {
  const fence = fenceFor(lines);
  L.push(fence);
  L.push(...lines);
  L.push(fence);
};

export async function generateReport(session: QASession): Promise<ReportPaths> {
  const dir = storage.getSessionDir(session.id);
  const jsonPath = path.join(dir, 'report.json');
  const mdPath = path.join(dir, 'report.md');

  const summary = computeSummary(session);

  const jsonBody = {
    sessionId: session.id,
    targetUrl: session.targetUrl,
    startedAt: iso(session.startedAt),
    endedAt: session.endedAt ? iso(session.endedAt) : null,
    durationSec: session.endedAt
      ? Math.floor((session.endedAt - session.startedAt) / 1000)
      : null,
    goals: session.goals ?? null,
    summary: session.summary ?? null,
    pagesVisited: session.pagesVisited,
    issues: session.issues,
    observations: session.observations,
    stats: session.stats,
  };

  await storage.ensureSessionDirs(session.id);
  await storage.writePrivateFile(jsonPath, JSON.stringify(jsonBody, null, 2));
  await storage.writePrivateFile(mdPath, renderMarkdown(session, summary, dir));

  return { json: jsonPath, markdown: mdPath };
}

const groupBySeverity = (issues: Issue[]): Record<IssueSeverity, Issue[]> => {
  const groups: Record<IssueSeverity, Issue[]> = { critical: [], major: [], minor: [] };
  for (const i of issues) groups[i.severity].push(i);
  return groups;
};

const renderMarkdown = (
  session: QASession,
  summary: ReportSummary,
  reportDir: string,
): string => {
  const L: string[] = [];

  L.push(`# AI-QA Report: ${session.targetUrl}`);
  L.push('');
  L.push('| | |');
  L.push('|---|---|');
  L.push(`| Session ID | \`${session.id}\` |`);
  L.push(`| Started | ${iso(session.startedAt)} |`);
  L.push(`| Ended | ${session.endedAt ? iso(session.endedAt) : '_(still active)_'} |`);
  L.push(`| Duration | ${summary.duration} |`);
  L.push(`| Pages visited | ${summary.pagesVisited} |`);
  L.push(`| Total issues | ${summary.totalIssues} |`);
  L.push(
    `| By severity | critical ${summary.bySeverity.critical} · major ${summary.bySeverity.major} · minor ${summary.bySeverity.minor} |`,
  );
  L.push('');

  if (session.goals) {
    L.push(`**Goals**: ${session.goals}`);
    L.push('');
  }

  if (session.summary) {
    L.push('## Summary');
    L.push('');
    L.push(session.summary);
    L.push('');
  }

  L.push('## Issues');
  L.push('');
  if (session.issues.length === 0) {
    L.push('_No issues logged._');
    L.push('');
  } else {
    const bySev = groupBySeverity(session.issues);
    for (const sev of ['critical', 'major', 'minor'] as IssueSeverity[]) {
      const group = bySev[sev];
      if (group.length === 0) continue;
      L.push(`### ${sev.toUpperCase()} (${group.length})`);
      L.push('');
      for (const issue of group) {
        renderIssueMd(L, issue, reportDir);
      }
    }
  }

  L.push('## Observations');
  L.push('');
  if (session.observations.length === 0) {
    L.push('_No observations logged._');
  } else {
    for (const obs of session.observations) {
      const tag = obs.tag ? ` \`${obs.tag}\`` : '';
      L.push(`- **${iso(obs.loggedAt)}**${tag}: ${obs.note}`);
    }
  }
  L.push('');

  L.push('## Pages Visited');
  L.push('');
  for (const url of session.pagesVisited) L.push(`- ${url}`);
  L.push('');

  L.push('## Stats');
  L.push('');
  L.push(`- Total clicks: ${session.stats.totalClicks}`);
  L.push(`- Total navigations: ${session.stats.totalNavigations}`);
  L.push(`- Total screenshots: ${session.stats.totalScreenshots}`);
  L.push('');

  return L.join('\n');
};

const renderIssueMd = (L: string[], issue: Issue, reportDir: string): void => {
  L.push(`#### ${issue.title}`);
  L.push('');
  L.push(issue.description);
  L.push('');
  L.push(`- **Location**: ${issue.location || '_(not set)_'}`);
  L.push(`- **Logged at**: ${iso(issue.loggedAt)}`);
  if (issue.reproductionSteps.length > 0) {
    L.push('- **Steps to reproduce**:');
    for (let i = 0; i < issue.reproductionSteps.length; i += 1) {
      L.push(`  ${i + 1}. ${issue.reproductionSteps[i]}`);
    }
  }
  if (issue.screenshotPath) {
    const rel = path.relative(reportDir, issue.screenshotPath).split(path.sep).join('/');
    L.push('');
    L.push(`![screenshot](${rel})`);
  }
  if (issue.consoleLogsAtTime && issue.consoleLogsAtTime.length > 0) {
    L.push('');
    L.push('**Console (at issue time)**:');
    pushCodeBlock(
      L,
      issue.consoleLogsAtTime.map((log) => `[${log.level}] ${log.text}`),
    );
  }
  if (issue.networkErrorsAtTime && issue.networkErrorsAtTime.length > 0) {
    L.push('');
    L.push('**Network errors (at issue time)**:');
    pushCodeBlock(
      L,
      issue.networkErrorsAtTime.map((err) => `${err.method} ${err.status} ${err.statusText} - ${err.url}`),
    );
  }
  L.push('');
};
