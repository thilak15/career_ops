import { spawn } from 'child_process';
import path from 'path';
import { ROOT } from './career-data.js';

// Only these scripts can be launched from the dashboard (basename without .mjs).
const ALLOWED = {
  scan: 'scan',
  'scan-aggregators': 'scan-aggregators',
  'scan-community': 'scan-community',
  'bulk-evaluate': 'bulk-evaluate',
  triage: 'triage-score',
  merge: 'merge-tracker',
  verify: 'verify-pipeline',
};

// Module-level singleton shared across API route invocations. Next.js dev may
// create multiple module instances, so stash it on globalThis.
const state = (globalThis.__careerOpsRunner ??= {
  clients: new Set(),
  buffer: [],
  running: null,
  child: null,
});

function broadcast(line) {
  state.buffer.push(line);
  if (state.buffer.length > 500) state.buffer.shift();
  for (const send of state.clients) send(line);
}

export function subscribe(send) {
  for (const line of state.buffer.slice(-100)) send(line);
  state.clients.add(send);
  return () => state.clients.delete(send);
}

export function isRunning() {
  return state.running;
}

function buildArgs(key, opts) {
  const args = [];
  const maxAge = Number.parseInt(opts.maxAge, 10);

  if (key === 'scan' && Number.isInteger(maxAge) && maxAge > 0 && maxAge <= 365) {
    args.push('--max-age', String(maxAge));
  }

  if (key === 'bulk-evaluate') {
    if (Number.isInteger(maxAge) && maxAge > 0 && maxAge <= 365) {
      args.push('--max-age', String(maxAge));
    }
    if (opts.company && typeof opts.company === 'string') {
      args.push('--company', opts.company);
    }
    if (Array.isArray(opts.ids) && opts.ids.length > 0) {
      args.push('--ids', opts.ids.join(','));
    }
    const limit = Number.parseInt(opts.limit, 10);
    if (Number.isInteger(limit) && limit > 0) {
      args.push('--limit', String(limit));
    }
    const minScore = Number.parseFloat(opts.minScore);
    if (Number.isFinite(minScore) && minScore >= 1 && minScore <= 5) {
      args.push('--min-score', String(minScore));
    }
  }

  if (key === 'triage') {
    const limit = Number.parseInt(opts.limit, 10);
    if (Number.isInteger(limit) && limit > 0) {
      args.push('--limit', String(limit));
    }
    if (opts.rescore === true) args.push('--rescore');
  }

  return args;
}

export function runScript(key, opts = {}) {
  if (!ALLOWED[key]) throw new Error(`Unknown script: ${key}`);
  if (state.running) throw new Error(`Already running: ${state.running}`);
  const scriptPath = path.join(/*turbopackIgnore: true*/ ROOT, `${ALLOWED[key]}.mjs`);
  const extraArgs = buildArgs(key, opts);

  state.running = key;
  broadcast(`\n$ node ${ALLOWED[key]}.mjs ${extraArgs.join(' ')}`.trimEnd() + '\n');
  const child = spawn(process.execPath, [scriptPath, ...extraArgs], {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  state.child = child;
  child.stdout.on('data', (d) => broadcast(d.toString()));
  child.stderr.on('data', (d) => broadcast(d.toString()));
  child.on('close', (code) => {
    broadcast(`\n${key} finished with exit code ${code}\n`);
    state.running = null;
    state.child = null;
  });
  child.on('error', (err) => {
    broadcast(`\n${key} failed to start: ${err.message}\n`);
    state.running = null;
    state.child = null;
  });
}

export function stopScript() {
  if (!state.child) return false;
  broadcast(`\nStopping ${state.running}...\n`);
  try {
    state.child.kill('SIGTERM');
  } catch {
    return false;
  }
  return true;
}
