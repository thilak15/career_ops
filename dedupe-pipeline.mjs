#!/usr/bin/env node

/**
 * dedupe-pipeline.mjs — collapse duplicate jobs in data/pipeline.json.
 *
 * The same role often appears from a direct ATS scan (real company link)
 * AND from an aggregator like Jooble (an indirect redirect to a job board).
 * This keeps the highest-priority source per role:
 *
 *   direct ATS/company  >  community (HN / YC)  >  aggregators
 *
 * When a lower-priority duplicate had already been triaged/evaluated, the
 * surviving entry inherits its pre_score / score / status so no evaluation
 * work is lost.
 *
 * Usage:
 *   node dedupe-pipeline.mjs [--dry-run]
 */

import { readFileSync, writeFileSync, existsSync } from 'fs';
import {
  PIPELINE_PATH,
  dedupeKey,
  sourcePriority,
} from './lib/pipeline-writer.mjs';

const dryRun = process.argv.includes('--dry-run');

if (!existsSync(PIPELINE_PATH)) {
  console.error(`${PIPELINE_PATH} not found.`);
  process.exit(1);
}

const pipeline = JSON.parse(readFileSync(PIPELINE_PATH, 'utf-8'));
if (!Array.isArray(pipeline)) {
  console.error('pipeline.json is not an array.');
  process.exit(1);
}

const hasScore = (j) => j && j.score != null && j.score !== '';

// Rank within a duplicate group: prefer direct source, then evaluated, then
// a real posted date, then the earliest fetched (most established) entry.
function betterOf(a, b) {
  const pa = sourcePriority(a.source);
  const pb = sourcePriority(b.source);
  if (pa !== pb) return pa > pb ? a : b;
  if (hasScore(a) !== hasScore(b)) return hasScore(a) ? a : b;
  const da = a.posted_date ? 1 : 0;
  const db = b.posted_date ? 1 : 0;
  if (da !== db) return da > db ? a : b;
  return (a.fetched_date || '') <= (b.fetched_date || '') ? a : b;
}

// Merge any progress (triage/eval) from a dropped duplicate into the winner.
function inheritProgress(winner, loser) {
  if (winner.pre_score == null && loser.pre_score != null) {
    winner.pre_score = loser.pre_score;
  }
  if (!hasScore(winner) && hasScore(loser)) {
    winner.score = loser.score;
    if (winner.status === 'pending' && loser.status) winner.status = loser.status;
    if (loser.report && !winner.report) winner.report = loser.report;
  }
}

const groups = new Map();
const noKey = [];
for (const job of pipeline) {
  const key = dedupeKey(job);
  if (!key) { noKey.push(job); continue; }
  if (!groups.has(key)) groups.set(key, []);
  groups.get(key).push(job);
}

const kept = [];
let removed = 0;
let atsPreferred = 0;
const examples = [];

for (const [, members] of groups) {
  if (members.length === 1) { kept.push(members[0]); continue; }
  let winner = members[0];
  for (let i = 1; i < members.length; i++) winner = betterOf(winner, members[i]);
  for (const m of members) {
    if (m === winner) continue;
    inheritProgress(winner, m);
    removed++;
    if (sourcePriority(winner.source) > sourcePriority(m.source)) {
      atsPreferred++;
      if (examples.length < 8) {
        examples.push(`  ${winner.company} — ${winner.title}\n    kept ${winner.source} · dropped ${m.source}`);
      }
    }
  }
  kept.push(winner);
}

const result = [...kept, ...noKey];

console.log(`Pipeline dedup${dryRun ? ' (dry run)' : ''}`);
console.log(`  before: ${pipeline.length} jobs`);
console.log(`  after:  ${result.length} jobs`);
console.log(`  removed duplicates: ${removed}`);
console.log(`  aggregator→direct upgrades: ${atsPreferred}`);
if (examples.length) {
  console.log('\nExamples of ATS/direct preferred over aggregator:');
  console.log(examples.join('\n'));
}

if (dryRun) {
  console.log('\n(dry run — no changes written)');
} else {
  writeFileSync(PIPELINE_PATH, JSON.stringify(result, null, 2), 'utf-8');
  console.log('\nWrote deduped pipeline.json');
}
