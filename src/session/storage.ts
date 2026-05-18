import { mkdir, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { logger } from '../logger.js';
import type { QASession } from './manager.js';

export function getSessionsRoot(): string {
  return path.join(homedir(), '.ai-qa', 'sessions');
}

export function getSessionDir(sessionId: string): string {
  return path.join(getSessionsRoot(), sessionId);
}

export function getScreenshotsDir(sessionId: string): string {
  return path.join(getSessionDir(sessionId), 'screenshots');
}

export async function ensureSessionDirs(sessionId: string): Promise<void> {
  await mkdir(getScreenshotsDir(sessionId), { recursive: true });
}

// Fire-and-forget: disk failure must not block in-memory tool operations.
// The in-memory session stays authoritative; the disk copy is for durability
// across restarts and for downstream tools (report generation, inspection).
export async function writeStateSnapshot(session: QASession): Promise<void> {
  try {
    const file = path.join(getSessionDir(session.id), 'state.json');
    await writeFile(file, JSON.stringify(session, null, 2), 'utf8');
  } catch (err) {
    logger.warn({ err, sessionId: session.id }, 'failed to persist session state');
  }
}
