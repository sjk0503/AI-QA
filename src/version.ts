import { readFileSync } from 'node:fs';

// src/version.ts and dist/version.js both sit one level below package.json.
const readVersion = (): string => {
  try {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
      version?: unknown;
    };
    return typeof pkg.version === 'string' ? pkg.version : '0.0.0';
  } catch {
    return '0.0.0';
  }
};

export const VERSION = readVersion();
