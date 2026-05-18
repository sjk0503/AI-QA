#!/usr/bin/env node
// Build the dashboard-ui sub-package and copy its dist output next to the
// compiled server output so Hono's serveStatic can find it at runtime.
// Platform-independent (uses Node fs.cpSync, not cp -r).

import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const uiDir = path.resolve(repoRoot, 'src/dashboard-ui');
const uiDist = path.resolve(uiDir, 'dist');
const distTarget = path.resolve(repoRoot, 'dist/dashboard-ui');

const run = (cmd, args, opts = {}) => {
  const res = spawnSync(cmd, args, { stdio: 'inherit', ...opts });
  if (res.status !== 0) {
    process.stderr.write(`\n[build-ui] ${cmd} ${args.join(' ')} exited with ${res.status}\n`);
    process.exit(res.status ?? 1);
  }
};

if (!existsSync(path.join(uiDir, 'node_modules'))) {
  process.stderr.write('[build-ui] installing dashboard-ui dependencies...\n');
  run('npm', ['install', '--silent'], { cwd: uiDir });
}

process.stderr.write('[build-ui] building dashboard-ui...\n');
run('npm', ['run', 'build'], { cwd: uiDir });

rmSync(distTarget, { recursive: true, force: true });
cpSync(uiDist, distTarget, { recursive: true });
process.stderr.write(`[build-ui] copied ${uiDist} -> ${distTarget}\n`);
