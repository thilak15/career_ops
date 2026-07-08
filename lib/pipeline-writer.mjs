/**
 * lib/pipeline-writer.mjs — shared writers for data/pipeline.json and
 * data/scan-history.tsv. Used by scan.mjs, scan-aggregators.mjs,
 * scan-community.mjs and any other scanner.
 */

import { readFileSync, writeFileSync, appendFileSync, existsSync, mkdirSync } from 'fs';
import { randomUUID } from 'crypto';

export const SCAN_HISTORY_PATH = 'data/scan-history.tsv';
export const PIPELINE_PATH = 'data/pipeline.json';
export const APPLICATIONS_PATH = 'data/applications.md';

mkdirSync('data', { recursive: true });

// ── Cross-source dedup helpers ───────────────────────────────────────
// The same job often shows up from a direct ATS scan (real company link)
// AND from an aggregator like Jooble (an indirect redirect to a job board).
// We prefer the ATS/direct version, so we dedup by a normalized
// company+title+city key and keep the highest-priority source.

// Higher = better link. When the same role shows up from multiple sources we
// keep the highest-priority one. Ranking is by how DIRECT the stored link is:
//   4  direct company / ATS scan (real careers-page URL)
//   3  community (HN "Who's Hiring" / YC) — usually a direct company link
//   2  aggregators that store the destination URL (JobsPipe→LinkedIn, SerpAPI,
//      JSearch, RemoteOK, WeWorkRemotely, email alerts) — single hop
//   1  Jooble / Adzuna — the stored link is an intermediate redirect page
//      (jooble.org/jdp/… or adzuna land/…) that bounces to another site
const REDIRECT_AGGREGATORS = new Set(['jooble', 'adzuna', 'adzuna-us']);

export function sourcePriority(source) {
  const s = String(source || '').toLowerCase();
  if (!s || s === 'ats' || s.endsWith('-api')) return 4; // direct company / ATS
  if (s === 'serpapi-company') return 3; // company's own careers site via Google Jobs
  if (s.startsWith('hackernews') || s.startsWith('yc')) return 3; // community, usually direct
  if (REDIRECT_AGGREGATORS.has(s)) return 1; // intermediate redirect link
  return 2; // aggregators with a direct destination link (LinkedIn, boards…)
}

const LEGAL_SUFFIXES = new Set([
  'inc', 'llc', 'ltd', 'limited', 'corp', 'corporation', 'co', 'company',
  'lp', 'llp', 'plc', 'gmbh', 'sa', 'ag', 'technologies', 'technology',
  'group', 'holdings', 'solutions', 'services', 'usa', 'us', 'america',
  'americas', 'the', 'labs',
]);

export function normalizeCompany(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')          // drop "(custom jobs API)" etc.
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w && !LEGAL_SUFFIXES.has(w))
    .join(' ')
    .trim();
}

export function normalizeTitle(title) {
  return String(title || '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\bsr\b/g, 'senior')
    .replace(/\bjr\b/g, 'junior')
    .split(/\s+/)
    .filter(Boolean)
    .join(' ')
    .trim();
}

// Reduce a free-form location to just the primary city so that
// "Sunnyvale, CA" and "Sunnyvale, California" collapse to "sunnyvale".
export function normalizeCity(loc) {
  const first = String(loc || '').split(/[;|/]/)[0] || '';
  if (/remote/i.test(first)) return 'remote';
  const city = first.split(',')[0] || '';
  return city.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

export function dedupeKey(job) {
  const c = normalizeCompany(job.company);
  const t = normalizeTitle(job.title || job.role);
  if (!c || !t) return null; // not enough info to dedup safely
  return `${c}::${t}::${normalizeCity(job.location)}`;
}

export function loadSeenUrls() {
  const seen = new Set();

  if (existsSync(SCAN_HISTORY_PATH)) {
    const lines = readFileSync(SCAN_HISTORY_PATH, 'utf-8').split('\n');
    for (const line of lines.slice(1)) {
      const url = line.split('\t')[0];
      if (url) seen.add(url);
    }
  }

  if (existsSync(PIPELINE_PATH)) {
    try {
      const pipeline = JSON.parse(readFileSync(PIPELINE_PATH, 'utf-8'));
      if (Array.isArray(pipeline)) pipeline.forEach((job) => job && job.url && seen.add(job.url));
    } catch {
      // Tolerate malformed pipeline.json — treat as empty.
    }
  }

  if (existsSync(APPLICATIONS_PATH)) {
    const text = readFileSync(APPLICATIONS_PATH, 'utf-8');
    for (const match of text.matchAll(/https?:\/\/[^\s|)]+/g)) {
      seen.add(match[0]);
    }
  }

  return seen;
}

export function loadSeenCompanyRoles() {
  const seen = new Set();
  if (existsSync(APPLICATIONS_PATH)) {
    const text = readFileSync(APPLICATIONS_PATH, 'utf-8');
    for (const match of text.matchAll(/\|[^|]+\|[^|]+\|\s*([^|]+)\s*\|\s*([^|]+)\s*\|/g)) {
      const company = match[1].trim().toLowerCase();
      const role = match[2].trim().toLowerCase();
      if (company && role && company !== 'company') {
        seen.add(`${company}::${role}`);
      }
    }
  }
  return seen;
}

export function appendToPipeline(offers) {
  if (!offers || offers.length === 0) return;

  let pipeline = [];
  if (existsSync(PIPELINE_PATH)) {
    try {
      const parsed = JSON.parse(readFileSync(PIPELINE_PATH, 'utf-8'));
      if (Array.isArray(parsed)) pipeline = parsed;
    } catch {
      console.warn('Could not read existing pipeline.json, creating new.');
    }
  }

  const fetched_date = new Date().toISOString().substring(0, 10);
  const existingUrls = new Set(pipeline.map((j) => j && j.url).filter(Boolean));

  // Index existing jobs by dedup key so an incoming direct/ATS job can
  // replace an already-stored aggregator duplicate (same company+role+city).
  const byKey = new Map();
  for (const job of pipeline) {
    const key = dedupeKey(job);
    if (key) byKey.set(key, job);
  }

  for (const o of offers) {
    if (!o.url || existingUrls.has(o.url)) continue;

    const raw = (o.date || '').trim();
    const posted = /^\d{4}-\d{2}-\d{2}/.test(raw) ? raw.slice(0, 10) : '';
    const entry = {
      id: `job_${randomUUID()}`,
      url: o.url,
      company: o.company,
      title: o.title || o.role,
      location: o.location || '',
      source: o.source || 'ats',
      posted_date: posted,
      fetched_date,
      status: 'pending',
      score: null,
      pre_score: null,
    };

    const key = dedupeKey(entry);
    const dup = key ? byKey.get(key) : null;

    if (dup) {
      // Duplicate role already in pipeline. Keep the higher-priority source
      // (ATS/direct > community > aggregator). If the incoming one wins,
      // swap in its link/source but preserve any evaluation already done.
      if (sourcePriority(entry.source) > sourcePriority(dup.source)) {
        existingUrls.add(entry.url);
        dup.url = entry.url;
        dup.company = entry.company;
        dup.title = entry.title;
        dup.location = entry.location || dup.location;
        dup.source = entry.source;
        if (!dup.posted_date && entry.posted_date) dup.posted_date = entry.posted_date;
      }
      // Otherwise the existing (equal/higher priority) wins — drop incoming.
      continue;
    }

    existingUrls.add(entry.url);
    if (key) byKey.set(key, entry);
    pipeline.push(entry);
  }

  writeFileSync(PIPELINE_PATH, JSON.stringify(pipeline, null, 2), 'utf-8');
}

export function appendToScanHistory(offers, date) {
  if (!offers || offers.length === 0) return;
  if (!existsSync(SCAN_HISTORY_PATH)) {
    writeFileSync(
      SCAN_HISTORY_PATH,
      'url\tfirst_seen\tportal\ttitle\tcompany\tstatus\n',
      'utf-8',
    );
  }
  const lines = offers
    .map(
      (o) =>
        `${o.url}\t${date}\t${o.source}\t${(o.title || '').replace(/\t/g, ' ')}\t${(o.company || '').replace(/\t/g, ' ')}\t${o.status || 'added'}`,
    )
    .join('\n') + '\n';
  appendFileSync(SCAN_HISTORY_PATH, lines, 'utf-8');
}
