import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { z } from 'zod';

export const ConfigSchema = z.object({
  dashboardPort: z.number().int().min(1).max(65535).default(7823),
  defaultWaitMs: z.number().int().min(0).max(30_000).default(1500),
  screenshotQuality: z.number().int().min(1).max(100).default(70),
  previewIntervalMs: z.number().int().min(500).max(10_000).default(2000),
  browserArgs: z.array(z.string()).default([]),
});

export type Config = z.infer<typeof ConfigSchema>;

export const CONFIG_PATH = path.join(homedir(), '.ai-qa', 'config.json');

let cached: Config | null = null;
let loadWarning: string | null = null;

export function loadConfig(): Config {
  if (cached) return cached;
  if (!existsSync(CONFIG_PATH)) {
    cached = ConfigSchema.parse({});
    return cached;
  }
  try {
    const raw = JSON.parse(readFileSync(CONFIG_PATH, 'utf8')) as unknown;
    cached = ConfigSchema.parse(raw);
  } catch (err) {
    loadWarning = err instanceof Error ? err.message : String(err);
    cached = ConfigSchema.parse({});
  }
  return cached;
}

export function getLoadWarning(): string | null {
  return loadWarning;
}

export function resetConfigCache(): void {
  cached = null;
  loadWarning = null;
}
