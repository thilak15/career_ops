#!/usr/bin/env node

/**
 * obscura-ctl.mjs — optional daemon manager for the Obscura stealth
 * browser (https://github.com/h4ckf0r0day/obscura).
 *
 * Career-ops works fine without Obscura; `lib/browser.mjs` will use
 * playwright-extra + stealth plugin when no `OBSCURA_WS` is set. Use
 * Obscura only if you've hit anti-bot pages that even stealth plugins
 * can't bypass.
 *
 * Setup (one-time): see docs/stealth.md.
 *
 * Usage:
 *   npm run obscura:start    # launches the binary, captures CDP URL
 *   npm run obscura:status   # shows whether running, pid, ws endpoint
 *   npm run obscura:stop     # SIGTERM the process
 */

import { spawn } from 'child_process';
import { readFileSync, writeFileSync, existsSync, unlinkSync } from 'fs';

const PID_PATH = '.obscura.pid';
const BINARY_DEFAULT = './bin/obscura';

function readPid() {
  if (!existsSync(PID_PATH)) return null;
  try {
    const data = JSON.parse(readFileSync(PID_PATH, 'utf-8'));
    return data;
  } catch {
    return null;
  }
}

function writePid(data) {
  writeFileSync(PID_PATH, JSON.stringify(data, null, 2), 'utf-8');
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function start() {
  const existing = readPid();
  if (existing && isAlive(existing.pid)) {
    console.log(`Obscura already running (pid ${existing.pid}).`);
    if (existing.ws) console.log(`OBSCURA_WS=${existing.ws}`);
    return;
  }

  const binary = process.env.OBSCURA_BINARY || BINARY_DEFAULT;
  if (!existsSync(binary)) {
    console.error(`Obscura binary not found at ${binary}.`);
    console.error('See docs/stealth.md for installation instructions.');
    process.exit(1);
  }

  console.log(`Starting ${binary}…`);
  const child = spawn(binary, ['--port', '9222', '--headless'], {
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let ws = null;
  await new Promise((resolve) => {
    const timer = setTimeout(resolve, 5_000);
    child.stdout.on('data', (chunk) => {
      const s = chunk.toString();
      const m = s.match(/ws:\/\/[^\s]+/);
      if (m) {
        ws = m[0];
        clearTimeout(timer);
        resolve();
      }
    });
  });
  child.unref();

  const data = { pid: child.pid, ws: ws || 'ws://127.0.0.1:9222', startedAt: Date.now() };
  writePid(data);
  console.log(`Started (pid ${data.pid}).`);
  console.log(`Set this in .env.local for career-ops to use it:`);
  console.log(`  OBSCURA_WS=${data.ws}`);
}

function status() {
  const data = readPid();
  if (!data) {
    console.log('Obscura is not running.');
    return;
  }
  if (!isAlive(data.pid)) {
    console.log(`Obscura pid ${data.pid} is stale (process gone). Cleaning up.`);
    try { unlinkSync(PID_PATH); } catch { /* */ }
    return;
  }
  console.log(`Obscura is running (pid ${data.pid}, started ${new Date(data.startedAt).toISOString()}).`);
  if (data.ws) console.log(`OBSCURA_WS=${data.ws}`);
}

function stop() {
  const data = readPid();
  if (!data) {
    console.log('Obscura is not running.');
    return;
  }
  if (isAlive(data.pid)) {
    try {
      process.kill(data.pid, 'SIGTERM');
      console.log(`Sent SIGTERM to pid ${data.pid}.`);
    } catch (err) {
      console.error(`Could not kill pid ${data.pid}: ${err.message}`);
    }
  }
  try { unlinkSync(PID_PATH); } catch { /* */ }
}

const cmd = process.argv[2];
if (cmd === 'start') {
  await start();
} else if (cmd === 'stop') {
  stop();
} else if (cmd === 'status') {
  status();
} else {
  console.error('Usage: node obscura-ctl.mjs {start|stop|status}');
  process.exit(1);
}
