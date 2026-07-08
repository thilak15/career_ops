#!/usr/bin/env node

/**
 * triage-score.mjs — Cheap pre-scoring for pipeline jobs.
 *
 * Batches pending jobs (title + company + location only, no JD fetch) into a
 * single prompt per batch and asks a cheap Gemini Flash model for a 1-5 fit
 * score against a compact profile summary. Writes `pre_score` back to
 * data/pipeline.json. Costs a tiny fraction of a full evaluation:
 * no web fetches, no report writing, one direct Gemini API call per ~25 jobs.
 *
 * API key resolution: GEMINI_API_KEY env var, then OpenCode's auth.json
 * (~/.local/share/opencode/auth.json, google entry).
 *
 * Usage:
 *   node triage-score.mjs                 # score all pending jobs without pre_score
 *   node triage-score.mjs --rescore      # re-score everything pending
 *   node triage-score.mjs --limit 50     # cap number of jobs scored
 *   node triage-score.mjs --model gemini-3-flash-preview
 */

import { readFileSync, writeFileSync, existsSync } from 'fs';
import { homedir } from 'os';
import path from 'path';

const PIPELINE_PATH = 'data/pipeline.json';
const CV_PATH = 'cv.md';
const BATCH_SIZE = 25;
const DEFAULT_MODEL = 'gemini-flash-lite-latest';

function resolveApiKey() {
  if (process.env.GEMINI_API_KEY) return process.env.GEMINI_API_KEY;
  const authPath = path.join(homedir(), '.local', 'share', 'opencode', 'auth.json');
  if (existsSync(authPath)) {
    try {
      const auth = JSON.parse(readFileSync(authPath, 'utf-8'));
      if (auth.google?.key) return auth.google.key;
    } catch {
      /* fall through */
    }
  }
  return null;
}

function parseArgs(argv) {
  const opts = { rescore: false, limit: null, model: DEFAULT_MODEL };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--rescore') opts.rescore = true;
    else if (argv[i] === '--limit') opts.limit = parseInt(argv[++i], 10);
    else if (argv[i] === '--model') opts.model = argv[++i];
  }
  return opts;
}

// Compact profile: summary + skills sections of cv.md, capped in size.
function buildProfileSummary() {
  if (!existsSync(CV_PATH)) return 'AI/ML engineer with data engineering background.';
  const cv = readFileSync(CV_PATH, 'utf-8');
  return cv.slice(0, 3500);
}

function extractJson(text) {
  // The model may wrap JSON in fences or prose; grab the first [...] block.
  const m = text.match(/\[[\s\S]*\]/);
  if (!m) return null;
  try {
    return JSON.parse(m[0]);
  } catch {
    return null;
  }
}

async function scoreBatch(jobs, profile, model, apiKey) {
  const list = jobs
    .map((j, i) => `${i + 1}. id=${j.id} | ${j.title} | ${j.company} | ${j.location || 'location unknown'}`)
    .join('\n');

  const prompt = [
    'You are a job-fit triage scorer. Based ONLY on the job titles, companies, and locations below,',
    'score how well each job fits this candidate profile on a 1-5 scale (5 = excellent fit).',
    'Candidate profile:',
    '---',
    profile,
    '---',
    'Scoring guidance: 5 = core AI/LLM/agentic engineering or AI solutions/forward-deployed roles;',
    '4 = strong adjacent (ML engineer, AI platform, data+AI); 3 = plausible (data engineering, platform);',
    '2 = weak (generic software, unrelated seniority); 1 = poor fit (different discipline).',
    'Jobs:',
    list,
    '',
    `Reply with ONLY a JSON array, no other text: [{"id":"...","score":4}, ...] — one entry per job, all ${jobs.length} jobs.`,
  ].join('\n');

  const attempt = async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 150_000);
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0, responseMimeType: 'application/json' },
          }),
          signal: controller.signal,
        },
      );
      if (!res.ok) {
        const body = await res.text();
        throw new Error(`Gemini API HTTP ${res.status}: ${body.slice(0, 200)}`);
      }
      return await res.json();
    } finally {
      clearTimeout(timer);
    }
  };

  let data;
  try {
    data = await attempt();
  } catch {
    data = await attempt(); // one retry on timeout/transient error
  }
  const text = data.candidates?.[0]?.content?.parts?.map((p) => p.text).join('') || '';

  const parsed = extractJson(text);
  if (!Array.isArray(parsed)) {
    throw new Error('Could not parse JSON scores from model output');
  }
  const byId = new Map();
  for (const row of parsed) {
    const score = Number(row.score);
    if (row.id && score >= 1 && score <= 5) byId.set(row.id, score);
  }
  return byId;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));

  const apiKey = resolveApiKey();
  if (!apiKey) {
    console.error('No Gemini API key found. Set GEMINI_API_KEY or log in to OpenCode with a Google key.');
    process.exit(1);
  }

  if (!existsSync(PIPELINE_PATH)) {
    console.log('No pipeline.json found. Run a scan first.');
    return;
  }
  const pipeline = JSON.parse(readFileSync(PIPELINE_PATH, 'utf-8'));

  let targets = pipeline.filter(
    (j) => j.status === 'pending' && (opts.rescore || j.pre_score == null),
  );
  if (opts.limit && opts.limit > 0) targets = targets.slice(0, opts.limit);

  if (targets.length === 0) {
    console.log('Nothing to score — all pending jobs already have a pre_score.');
    return;
  }

  const profile = buildProfileSummary();
  const batches = [];
  for (let i = 0; i < targets.length; i += BATCH_SIZE) {
    batches.push(targets.slice(i, i + BATCH_SIZE));
  }

  console.log(`Triage scoring ${targets.length} jobs in ${batches.length} batch(es) using ${opts.model}`);

  let scored = 0;
  let failed = 0;

  for (let b = 0; b < batches.length; b++) {
    const batch = batches[b];
    process.stdout.write(`Batch ${b + 1}/${batches.length} (${batch.length} jobs)... `);
    try {
      const scores = await scoreBatch(batch, profile, opts.model, apiKey);
      for (const job of batch) {
        if (scores.has(job.id)) {
          job.pre_score = scores.get(job.id);
          scored++;
        }
      }
      // Persist after every batch so progress survives interruption.
      writeFileSync(PIPELINE_PATH, JSON.stringify(pipeline, null, 2), 'utf-8');
      console.log(`done (${scores.size} scored)`);
    } catch (err) {
      failed += batch.length;
      console.log(`FAILED: ${err.message}`);
    }
  }

  const dist = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
  for (const j of pipeline) {
    if (j.status === 'pending' && j.pre_score) dist[j.pre_score] = (dist[j.pre_score] || 0) + 1;
  }

  console.log(`\nTriage complete: ${scored} scored, ${failed} failed.`);
  console.log('Pending score distribution:');
  for (const s of [5, 4, 3, 2, 1]) {
    console.log(`  ${s}/5: ${dist[s] || 0} jobs`);
  }
  console.log('\nRun full evaluation on top scorers: node bulk-evaluate.mjs --min-score 4');
}

main().catch((err) => {
  console.error('Fatal:', err.message);
  process.exit(1);
});
