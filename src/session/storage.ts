import { chmod, mkdir, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { logger } from '../logger.js';
import type { QASession } from './manager.js';

// Session folders hold screenshots of whatever the browser showed (often a
// logged-in app), so keep them readable by the current user only.
const DIR_MODE = 0o700;
const FILE_MODE = 0o600;

export function getDataRoot(): string {
  return path.join(homedir(), '.ai-qa');
}

export function getSessionsRoot(): string {
  return path.join(getDataRoot(), 'sessions');
}

export function getSessionDir(sessionId: string): string {
  return path.join(getSessionsRoot(), sessionId);
}

export function getScreenshotsDir(sessionId: string): string {
  return path.join(getSessionDir(sessionId), 'screenshots');
}

let rootsTightened = false;

// Folders created by older versions are world-readable (0755); tighten them once.
const tightenRoots = async (): Promise<void> => {
  if (rootsTightened || process.platform === 'win32') return;
  rootsTightened = true;
  for (const dir of [getDataRoot(), getSessionsRoot()]) {
    try {
      await chmod(dir, DIR_MODE);
    } catch (err) {
      logger.debug({ err, dir }, 'could not tighten ai-qa folder permissions');
    }
  }
};

export async function ensureSessionDirs(sessionId: string): Promise<void> {
  await mkdir(getScreenshotsDir(sessionId), { recursive: true, mode: DIR_MODE });
  await tightenRoots();
}

/** Write a file inside a session folder with owner-only permissions. */
export async function writePrivateFile(file: string, data: string): Promise<void> {
  await writeFile(file, data, { encoding: 'utf8', mode: FILE_MODE });
}

// Fire-and-forget: disk failure must not block in-memory tool operations.
// The in-memory session stays authoritative; the disk copy is for durability
// across restarts and for downstream tools (report generation, inspection).
export async function writeStateSnapshot(session: QASession): Promise<void> {
  try {
    const file = path.join(getSessionDir(session.id), 'state.json');
    await writePrivateFile(file, JSON.stringify(session, null, 2));
  } catch (err) {
    logger.warn({ err, sessionId: session.id }, 'failed to persist session state');
  }
}
