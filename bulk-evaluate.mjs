#!/usr/bin/env node

/**
 * bulk-evaluate.mjs — Isolated Bulk Pipeline Processor
 * Uses OpenCode by default for execution.
 * Reads pipeline.json instead of .md.
 *
 * Filtering flags (only evaluate a subset of pending jobs):
 *   --company <name>   only jobs whose company matches (case-insensitive substring)
 *   --max-age <days>   only jobs posted within the last N days
 *   --ids <a,b,c>      only jobs with these pipeline ids
 *   --limit <n>        stop after evaluating N jobs
 *   --min-score <n>    only jobs whose triage pre_score is >= n (see triage-score.mjs)
 *
 * Live control (read between jobs from data/bulk-control.json):
 *   { "stop": true }             stop cleanly after the current job
 *   { "skipIds": ["id1", ...] }  skip these jobs without evaluating them
 *
 * Live progress is written to data/bulk-progress.json for the dashboard.
 */

import { readFileSync, writeFileSync, existsSync } from 'fs';
import { exec } from 'child_process';
import util from 'util';

const execPromise = util.promisify(exec);
const PIPELINE_PATH = 'data/pipeline.json';
const PROGRESS_PATH = 'data/bulk-progress.json';
const CONTROL_PATH = 'data/bulk-control.json';

function parseArgs(argv) {
  const opts = { company: null, maxAge: null, ids: null, limit: null, minScore: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--company') opts.company = (argv[++i] || '').toLowerCase();
    else if (a === '--max-age') opts.maxAge = parseInt(argv[++i], 10);
    else if (a === '--ids') opts.ids = new Set((argv[++i] || '').split(',').map((s) => s.trim()).filter(Boolean));
    else if (a === '--limit') opts.limit = parseInt(argv[++i], 10);
    else if (a === '--min-score') opts.minScore = parseFloat(argv[++i]);
  }
  return opts;
}

function readControl() {
  try {
    if (!existsSync(CONTROL_PATH)) return { stop: false, skipIds: [] };
    const c = JSON.parse(readFileSync(CONTROL_PATH, 'utf-8'));
    return { stop: !!c.stop, skipIds: Array.isArray(c.skipIds) ? c.skipIds : [] };
  } catch {
    return { stop: false, skipIds: [] };
  }
}

function writeControl(control) {
  writeFileSync(CONTROL_PATH, JSON.stringify(control, null, 2), 'utf-8');
}

function writeProgress(progress) {
  writeFileSync(PROGRESS_PATH, JSON.stringify(progress, null, 2), 'utf-8');
}

function daysAgo(dateStr) {
  if (!dateStr) return null;
  const t = Date.parse(dateStr);
  if (Number.isNaN(t)) return null;
  return Math.floor((Date.now() - t) / 86_400_000);
}

async function bulkEvaluate() {
  const opts = parseArgs(process.argv.slice(2));

  if (!existsSync(PIPELINE_PATH)) {
    console.log('No pipeline.json found.');
    return;
  }

  let pipeline = [];
  try {
    pipeline = JSON.parse(readFileSync(PIPELINE_PATH, 'utf-8'));
  } catch (e) {
    console.error('Failed to parse pipeline.json', e);
    return;
  }

  let pendingJobs = pipeline.filter((j) => j.status === 'pending');

  // Apply filters so we only evaluate the requested subset.
  if (opts.ids) pendingJobs = pendingJobs.filter((j) => opts.ids.has(j.id));
  if (opts.company) pendingJobs = pendingJobs.filter((j) => (j.company || '').toLowerCase().includes(opts.company));
  if (opts.maxAge && opts.maxAge > 0) {
    pendingJobs = pendingJobs.filter((j) => {
      const d = daysAgo(j.posted_date);
      return d !== null && d < opts.maxAge;
    });
  }
  if (opts.minScore != null && !Number.isNaN(opts.minScore)) {
    pendingJobs = pendingJobs.filter((j) => (j.pre_score ?? 0) >= opts.minScore);
  }
  if (opts.limit && opts.limit > 0) pendingJobs = pendingJobs.slice(0, opts.limit);

  const filterParts = [];
  if (opts.company) filterParts.push(`company~"${opts.company}"`);
  if (opts.maxAge) filterParts.push(`posted<${opts.maxAge}d`);
  if (opts.ids) filterParts.push(`${opts.ids.size} selected`);
  if (opts.limit) filterParts.push(`limit ${opts.limit}`);
  if (opts.minScore != null) filterParts.push(`pre_score>=${opts.minScore}`);
  const filterLabel = filterParts.length ? ` (filter: ${filterParts.join(', ')})` : '';

  // Reset control on a fresh run so a previous stop doesn't leak in.
  writeControl({ stop: false, skipIds: [] });

  if (pendingJobs.length === 0) {
    console.log('No pending jobs match the current filter.');
    writeProgress({
      running: false,
      total: 0,
      index: 0,
      current: null,
      results: [],
      startedAt: new Date().toISOString(),
      finishedAt: new Date().toISOString(),
    });
    return;
  }

  console.log(`Starting bulk evaluation for ${pendingJobs.length} jobs${filterLabel}...`);

  const startedAt = new Date().toISOString();
  const results = [];
  let evaluated = 0;
  let skipped = 0;
  let stopped = false;

  writeProgress({
    running: true,
    total: pendingJobs.length,
    index: 0,
    current: null,
    results,
    startedAt,
    finishedAt: null,
  });

  for (let i = 0; i < pendingJobs.length; i++) {
    const job = pendingJobs[i];
    const control = readControl();

    if (control.stop) {
      console.log('\nStop requested — halting after completed jobs.');
      stopped = true;
      break;
    }

    if (control.skipIds.includes(job.id)) {
      console.log(`\n[${i + 1}/${pendingJobs.length}] Skipped ${job.company} — ${job.title || job.role}`);
      results.push({ id: job.id, company: job.company, role: job.title || job.role, status: 'skipped', score: null });
      skipped++;
      writeProgress({ running: true, total: pendingJobs.length, index: i + 1, current: null, results, startedAt, finishedAt: null });
      continue;
    }

    const roleLabel = job.title || job.role || 'Unknown role';
    console.log(`\n[${i + 1}/${pendingJobs.length}] Evaluating ${job.company} — ${roleLabel}`);
    console.log(`    ${job.url}`);

    writeProgress({
      running: true,
      total: pendingJobs.length,
      index: i,
      current: { id: job.id, company: job.company, role: roleLabel, url: job.url, phase: 'evaluating' },
      results,
      startedAt,
      finishedAt: null,
    });

    const prompt = `Evaluate ONLY this single job URL: ${job.url} and absolutely nothing else. Parse the role, score it against my profile strictly as a NUMBER out of 5 (e.g. 4.8/5), append the result with the numerical Final Score explicitly to the tracker applications.md, and create the Markdown report. DO NOT use letter grades. DO NOT generate a PDF resume. DO NOT touch the other pending jobs.`;

    try {
      const { stdout } = await execPromise(`opencode run "${prompt}"`, {
        cwd: process.cwd(),
        timeout: 180000, // 3 min timeout
      });

      const scoreMatch = stdout.match(/Score:\s*(\d\.\d\/\d)/i) || stdout.match(/(\d\.\d\/\d)/);
      job.score = scoreMatch ? scoreMatch[1] : 'Evaluated';
      job.status = 'evaluated';
      evaluated++;
      console.log(`    Completed ${job.company} (${job.score})`);
      results.push({ id: job.id, company: job.company, role: roleLabel, status: 'evaluated', score: job.score });
    } catch (err) {
      console.error(`    Evaluation failed for ${job.url}: ${err.message}`);
      results.push({ id: job.id, company: job.company, role: roleLabel, status: 'failed', score: null });
    }

    writeProgress({ running: true, total: pendingJobs.length, index: i + 1, current: null, results, startedAt, finishedAt: null });
  }

  // Save modifications back to pipeline.json (status/score updates by reference).
  writeFileSync(PIPELINE_PATH, JSON.stringify(pipeline, null, 2), 'utf-8');

  if (evaluated > 0) {
    try {
      console.log('\nMerging tracker additions...');
      await execPromise('node merge-tracker.mjs');
    } catch (e) {
      console.error('Failed merging tracker additions', e);
    }
  }

  writeProgress({
    running: false,
    total: pendingJobs.length,
    index: pendingJobs.length,
    current: null,
    results,
    startedAt,
    finishedAt: new Date().toISOString(),
  });

  console.log(`\nBulk evaluation ${stopped ? 'stopped' : 'complete'}: ${evaluated} evaluated, ${skipped} skipped.`);
}

bulkEvaluate().catch(console.error);
