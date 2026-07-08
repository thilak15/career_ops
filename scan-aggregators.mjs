#!/usr/bin/env node

/**
 * scan-aggregators.mjs — US-only aggregator scanner.
 *
 * Pulls job postings from third-party aggregators that index LinkedIn /
 * Indeed / Glassdoor / company sites legally and expose them as JSON.
 * Every source is pinned to United States.
 *
 * Sources (free tiers):
 *   - SerpAPI Google Jobs   — requires SERPAPI_KEY (250 queries/month)
 *   - JSearch (RapidAPI)    — requires RAPIDAPI_KEY (200 calls/month)
 *   - Adzuna                — requires ADZUNA_APP_ID + ADZUNA_APP_KEY (1,000/mo)
 *   - Jooble                — requires JOOBLE_API_KEY (free key, 2M+ jobs)
 *   - JobsPipe              — requires JOBSPIPE_API_KEY (5,000 req/mo free)
 *   - RemoteOK              — no key, US-friendly filter applied
 *   - WeWorkRemotely        — RSS, no key, US-friendly filter applied
 *
 * Usage:
 *   node scan-aggregators.mjs [--dry-run] [--source <name>]
 *
 * Configure queries and per-source enabled flags in portals.yml under
 * the `aggregators:` block.
 */

import './lib/env.mjs';
import { readFileSync, writeFileSync, existsSync } from 'fs';
import yaml from 'js-yaml';
import { fetchData, parallelMap } from './lib/fetcher.mjs';
import { buildTitleFilter, buildLocationFilter, isUSFriendly } from './lib/location-filter.mjs';
import {
  loadSeenUrls,
  loadSeenCompanyRoles,
  appendToPipeline,
  appendToScanHistory,
} from './lib/pipeline-writer.mjs';

const PORTALS_PATH = 'portals.yml';
const parseYaml = yaml.load;

function safeStr(v) { return v == null ? '' : String(v); }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// US state + territory codes for detecting US locations in free-form strings
// like "Santa Clara, CA" or "Austin, Texas".
const US_STATE_CODES = new Set([
  'AL', 'AK', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'FL', 'GA', 'HI', 'ID',
  'IL', 'IN', 'IA', 'KS', 'KY', 'LA', 'ME', 'MD', 'MA', 'MI', 'MN', 'MS',
  'MO', 'MT', 'NE', 'NV', 'NH', 'NJ', 'NM', 'NY', 'NC', 'ND', 'OH', 'OK',
  'OR', 'PA', 'RI', 'SC', 'SD', 'TN', 'TX', 'UT', 'VT', 'VA', 'WA', 'WV',
  'WI', 'WY', 'DC', 'PR',
]);

// True when a free-form location string clearly refers to the United States.
// Used for aggregators (e.g. JobsPipe) that return worldwide results and
// offer no server-side country filter.
function isUSLocation(loc) {
  const s = safeStr(loc).trim();
  if (!s) return false;
  const lower = s.toLowerCase();
  if (lower.includes('united states') || lower.includes('u.s.') || /\busa?\b/.test(lower)) {
    return true;
  }
  // Match a trailing 2-letter state code, e.g. "Santa Clara, CA".
  const codeMatch = s.match(/,\s*([A-Z]{2})\b(?:\s*,\s*(?:USA|United States))?\s*$/);
  if (codeMatch && US_STATE_CODES.has(codeMatch[1])) return true;
  return false;
}

// ── Company-targeted queries with rotation ───────────────────────────
// Aggregators like Jooble rank results by keyword relevance, so big-tech
// giants (Apple, Google, etc.) only surface when the company NAME is in
// the query. We keep a large list of target companies (config/h1b-sponsors.txt)
// and rotate through a batch of them each scan so we cover everyone over
// time without exhausting the free monthly request budget.

const ROTATION_STATE_PATH = 'data/.aggregator-rotation.json';

function loadCompanyList(path) {
  if (!path || !existsSync(path)) return [];
  return readFileSync(path, 'utf-8')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));
}

function readRotationState() {
  if (!existsSync(ROTATION_STATE_PATH)) return {};
  try {
    return JSON.parse(readFileSync(ROTATION_STATE_PATH, 'utf-8')) || {};
  } catch {
    return {};
  }
}

function writeRotationState(state) {
  try {
    writeFileSync(ROTATION_STATE_PATH, JSON.stringify(state, null, 2));
  } catch {
    /* non-fatal */
  }
}

// Returns the next batch of company-targeted query strings for a given
// source, advancing (and persisting) its rotation offset. Set perScan to 0
// or a falsy value to send the whole list in one scan.
function buildCompanyQueries(sourceKey, cfg, { persist = true } = {}) {
  const ct = (cfg && cfg.company_targeting) || {};
  if (!ct.enabled) return [];
  const companies = loadCompanyList(ct.file || 'config/h1b-sponsors.txt');
  if (companies.length === 0) return [];

  const suffix = ct.suffix != null ? ct.suffix : 'AI machine learning data engineer';
  const perScan = Number(ct.per_scan) > 0 ? Number(ct.per_scan) : companies.length;
  const count = Math.min(perScan, companies.length);

  const state = readRotationState();
  const offset = Number(state[sourceKey]) || 0;

  const batch = [];
  for (let i = 0; i < count; i++) {
    const company = companies[(offset + i) % companies.length];
    batch.push(suffix ? `${company} ${suffix}` : company);
  }

  if (persist) {
    state[sourceKey] = (offset + count) % companies.length;
    writeRotationState(state);
  }

  return batch;
}

// ── SerpAPI Google Jobs ──────────────────────────────────────────────

// Third-party job boards. When Google Jobs offers several "apply" options we
// skip these in favour of the company's own careers site / ATS page.
const JOB_BOARD_HOSTS = [
  'linkedin.', 'indeed.', 'glassdoor.', 'ziprecruiter.', 'dice.', 'monster.',
  'simplyhired.', 'talent.com', 'careerbuilder.', 'snagajob.', 'lensa.',
  'jobget.', 'adzuna.', 'jooble.', 'trabajo.', 'recruit.net', 'jobrapido',
  'learn4good', 'whatjobs', 'jobs2careers', 'joblist.', 'getwork.',
  'startwire.', 'themuse.', 'wellfound.', 'builtin.',
];

function isJobBoard(url) {
  const u = String(url || '').toLowerCase();
  return JOB_BOARD_HOSTS.some((h) => u.includes(h));
}

// Choose the most direct apply URL from a Google Jobs result. Google lists
// several apply options (company site, LinkedIn, Indeed…); we prefer the one
// that is NOT a third-party board, i.e. the company's own portal / ATS
// (jobs.apple.com, boards.greenhouse.io/…, myworkdayjobs.com, …).
function pickApplyLink(j) {
  const opts = (j.apply_options || []).map((o) => o && o.link).filter(Boolean);
  const direct = opts.find((u) => !isJobBoard(u));
  return direct || opts[0] || j.related_links?.[0]?.link || j.share_link || j.via;
}

async function fetchSerpAPI({ queries = [], location = 'United States', gl = 'us' }) {
  const key = process.env.SERPAPI_KEY;
  if (!key) return { jobs: [], error: 'SERPAPI_KEY missing in .env.local' };
  const all = [];
  for (const q of queries) {
    const url = `https://serpapi.com/search.json?engine=google_jobs&q=${encodeURIComponent(q)}&location=${encodeURIComponent(location)}&gl=${gl}&google_domain=google.com&hl=en&api_key=${key}`;
    try {
      const data = await fetchData({ url, timeout: 30_000 });
      const items = (data && data.jobs_results) || [];
      for (const j of items) {
        const applyUrl = pickApplyLink(j);
        all.push({
          title: safeStr(j.title),
          url: safeStr(applyUrl),
          company: safeStr(j.company_name),
          location: safeStr(j.location),
          date: safeStr(j.detected_extensions?.posted_at || ''),
          // Tag whether we landed on the company's own site or a job board,
          // so the dashboard source filter can distinguish them.
          source: isJobBoard(applyUrl) ? 'serpapi-board' : 'serpapi-company',
        });
      }
    } catch (err) {
      all.push({ __error: { source: 'serpapi', query: q, error: err.message } });
    }
  }
  return { jobs: all };
}

// ── JSearch via RapidAPI ─────────────────────────────────────────────

async function fetchJSearch({ queries = [], country = 'us' }) {
  const key = process.env.RAPIDAPI_KEY;
  if (!key) return { jobs: [], error: 'RAPIDAPI_KEY missing in .env.local' };
  const all = [];
  for (const q of queries) {
    const url = `https://jsearch.p.rapidapi.com/search?query=${encodeURIComponent(q)}&country=${country}&page=1`;
    try {
      const data = await fetchData({
        url,
        headers: {
          'X-RapidAPI-Key': key,
          'X-RapidAPI-Host': 'jsearch.p.rapidapi.com',
        },
        timeout: 30_000,
      });
      const items = (data && data.data) || [];
      for (const j of items) {
        all.push({
          title: safeStr(j.job_title),
          url: safeStr(j.job_apply_link || j.job_google_link),
          company: safeStr(j.employer_name),
          location: safeStr([j.job_city, j.job_state, j.job_country].filter(Boolean).join(', ')),
          date: safeStr(j.job_posted_at_datetime_utc || '').substring(0, 10),
          source: 'jsearch',
        });
      }
    } catch (err) {
      all.push({ __error: { source: 'jsearch', query: q, error: err.message } });
    }
  }
  return { jobs: all };
}

// ── Adzuna (US endpoint only) ────────────────────────────────────────

async function fetchAdzuna({ queries = [] }) {
  const appId = process.env.ADZUNA_APP_ID;
  const appKey = process.env.ADZUNA_APP_KEY;
  if (!appId || !appKey) return { jobs: [], error: 'ADZUNA_APP_ID and/or ADZUNA_APP_KEY missing' };
  const all = [];
  for (const q of queries) {
    const url = `https://api.adzuna.com/v1/api/jobs/us/search/1?app_id=${appId}&app_key=${appKey}&results_per_page=50&what=${encodeURIComponent(q)}&content-type=application/json`;
    try {
      const data = await fetchData({ url, timeout: 30_000 });
      const items = (data && data.results) || [];
      for (const j of items) {
        all.push({
          title: safeStr(j.title),
          url: safeStr(j.redirect_url),
          company: safeStr(j.company && j.company.display_name),
          location: safeStr(j.location && (j.location.display_name || (j.location.area && j.location.area.join(', ')))),
          date: safeStr(j.created || '').substring(0, 10),
          source: 'adzuna-us',
        });
      }
    } catch (err) {
      all.push({ __error: { source: 'adzuna', query: q, error: err.message } });
    }
  }
  return { jobs: all };
}

// ── Jooble (free key, 2M+ jobs from 1,000+ sources) ──────────────────
// POST https://jooble.org/api/{key}  body: { keywords, location, page }
// Returns { totalCount, jobs: [{ title, location, snippet, salary,
//           source, type, link, company, updated, id }] }

async function fetchJooble({ queries = [], location = 'United States' }) {
  const key = process.env.JOOBLE_API_KEY;
  if (!key) return { jobs: [], error: 'JOOBLE_API_KEY missing in .env.local' };
  const all = [];
  for (const q of queries) {
    try {
      const data = await fetchData({
        url: `https://jooble.org/api/${key}`,
        method: 'POST',
        body: { keywords: q, location },
        expect: 'json',
        timeout: 30_000,
      });
      const items = (data && data.jobs) || [];
      for (const j of items) {
        all.push({
          title: safeStr(j.title),
          url: safeStr(j.link),
          company: safeStr(j.company),
          location: safeStr(j.location),
          date: safeStr(j.updated || '').substring(0, 10),
          source: 'jooble',
        });
      }
    } catch (err) {
      all.push({ __error: { source: 'jooble', query: q, error: err.message } });
    }
  }
  return { jobs: all };
}

// ── JobsPipe (5,000 req/mo free, 30+ ATS + boards, normalized) ───────
// POST https://api.jobspipe.dev/v1/jobs/search
//   Authorization: Bearer {key}
//   body: { job_title_or: [...], limit, posted_at_max_age_days }
// Returns { metadata: {...}, data: [{ id, title, company, source,
//           location: {city,region,country,remote}|string, posted_at,
//           apply_url }] }

async function fetchJobsPipe({ queries = [], limit = 100, maxAgeDays = null, usOnly = true }) {
  const key = process.env.JOBSPIPE_API_KEY;
  if (!key) return { jobs: [], error: 'JOBSPIPE_API_KEY missing in .env.local' };
  const all = [];
  // Free tier: 100 credits/month, 2 req/sec. Each query = 1 credit, so we
  // request the max jobs per call and throttle to stay under the rate limit.
  for (let i = 0; i < queries.length; i++) {
    const q = queries[i];
    if (i > 0) await sleep(600); // ≤2 req/sec
    const body = { job_title_or: [q], limit };
    if (maxAgeDays && maxAgeDays > 0) body.posted_at_max_age_days = maxAgeDays;
    try {
      const data = await fetchData({
        url: 'https://api.jobspipe.dev/v1/jobs/search',
        method: 'POST',
        body,
        headers: { Authorization: `Bearer ${key}` },
        expect: 'json',
        timeout: 30_000,
      });
      const items = (data && (data.data || data.jobs)) || [];
      for (const j of items) {
        // JobsPipe's live schema uses job_title / url / date_posted and a
        // free-form location string (their marketing docs are out of date).
        let loc = '';
        if (typeof j.location === 'string') {
          loc = j.location;
        } else if (j.location && typeof j.location === 'object') {
          loc = [j.location.city, j.location.region, j.location.country]
            .filter(Boolean)
            .join(', ');
          if (!loc && (j.location.remote || j.remote)) loc = 'Remote';
        }
        // JobsPipe returns worldwide results and ignores country filters,
        // so keep only US postings (no extra credits — filtering is local).
        if (usOnly && !isUSLocation(loc)) continue;
        all.push({
          title: safeStr(j.job_title || j.title),
          url: safeStr(j.url || j.final_url || j.source_url || j.apply_url),
          company: safeStr(j.company),
          location: loc,
          date: safeStr(j.date_posted || j.posted_at || '').substring(0, 10),
          source: 'jobspipe',
        });
      }
    } catch (err) {
      all.push({ __error: { source: 'jobspipe', query: q, error: err.message } });
    }
  }
  return { jobs: all };
}

// ── RemoteOK (public, no key, US-friendly filter) ────────────────────

async function fetchRemoteOK({ requireUSFriendly = true }) {
  try {
    const data = await fetchData({ url: 'https://remoteok.com/api', timeout: 30_000 });
    if (!Array.isArray(data)) return { jobs: [] };
    const out = [];
    for (const j of data) {
      if (j.legal) continue; // first item is a legal disclaimer
      if (!j.url) continue;
      const loc = safeStr(j.location);
      if (requireUSFriendly && !isUSFriendly(`${j.position || ''} ${loc} ${(j.tags || []).join(' ')}`)) {
        continue;
      }
      out.push({
        title: safeStr(j.position || j.role),
        url: safeStr(j.url),
        company: safeStr(j.company),
        location: loc,
        date: safeStr(j.date || '').substring(0, 10),
        source: 'remoteok',
      });
    }
    return { jobs: out };
  } catch (err) {
    return { jobs: [], error: err.message };
  }
}

// ── WeWorkRemotely RSS (US-friendly filter) ──────────────────────────

async function fetchWeWorkRemotely({ requireUSFriendly = true }) {
  try {
    const xml = await fetchData({
      url: 'https://weworkremotely.com/categories/remote-programming-jobs.rss',
      expect: 'text',
      timeout: 30_000,
    });
    if (typeof xml !== 'string') return { jobs: [] };
    const out = [];
    for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
      const block = m[1];
      const title = (block.match(/<title>(?:<!\[CDATA\[)?(.*?)(?:\]\]>)?<\/title>/) || [])[1] || '';
      const link = (block.match(/<link>(.*?)<\/link>/) || [])[1] || '';
      const region = (block.match(/<region>(?:<!\[CDATA\[)?(.*?)(?:\]\]>)?<\/region>/) || [])[1] || '';
      const pubDate = (block.match(/<pubDate>(.*?)<\/pubDate>/) || [])[1] || '';

      const text = `${title} ${region}`;
      if (requireUSFriendly && !isUSFriendly(text)) continue;

      out.push({
        title: title.replace(/\s*at\s.*$/i, '').trim() || title,
        url: link.trim(),
        company: (title.match(/\sat\s(.+)/i) || [])[1] || '',
        location: region || 'Remote (Worldwide)',
        date: pubDate ? new Date(pubDate).toISOString().substring(0, 10) : '',
        source: 'weworkremotely',
      });
    }
    return { jobs: out };
  } catch (err) {
    return { jobs: [], error: err.message };
  }
}

// ── Main ─────────────────────────────────────────────────────────────

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const sourceFlag = args.indexOf('--source');
  const filterSource = sourceFlag !== -1 ? args[sourceFlag + 1] : null;

  if (!existsSync(PORTALS_PATH)) {
    console.error('Error: portals.yml not found.');
    process.exit(1);
  }
  const config = parseYaml(readFileSync(PORTALS_PATH, 'utf-8'));
  const aggCfg = config.aggregators || {};
  const titleFilter = buildTitleFilter(config.title_filter);
  const locationFilter = buildLocationFilter(config.location_filter);

  const seenUrls = loadSeenUrls();
  const seenCompanyRoles = loadSeenCompanyRoles();
  const date = new Date().toISOString().slice(0, 10);

  const tasks = [];
  const want = (name) => (!filterSource || filterSource === name) && aggCfg[name] && aggCfg[name].enabled;

  if (want('serpapi')) {
    const serpQueries = [
      ...(aggCfg.serpapi.queries || []),
      ...buildCompanyQueries('serpapi', aggCfg.serpapi, { persist: !dryRun }),
    ];
    tasks.push(['serpapi', fetchSerpAPI({
      queries: serpQueries,
      location: aggCfg.serpapi.location || 'United States',
      gl: aggCfg.serpapi.gl || 'us',
    })]);
  }
  if (want('jsearch')) {
    tasks.push(['jsearch', fetchJSearch({
      queries: aggCfg.jsearch.queries || [],
      country: aggCfg.jsearch.country || 'us',
    })]);
  }
  if (want('adzuna')) {
    tasks.push(['adzuna', fetchAdzuna({
      queries: aggCfg.adzuna.queries || [],
    })]);
  }
  if (want('jooble')) {
    const joobleQueries = [
      ...(aggCfg.jooble.queries || []),
      ...buildCompanyQueries('jooble', aggCfg.jooble, { persist: !dryRun }),
    ];
    tasks.push(['jooble', fetchJooble({
      queries: joobleQueries,
      location: aggCfg.jooble.location || 'United States',
    })]);
  }
  if (want('jobspipe')) {
    tasks.push(['jobspipe', fetchJobsPipe({
      queries: aggCfg.jobspipe.queries || [],
      limit: aggCfg.jobspipe.limit || 100,
      maxAgeDays: aggCfg.jobspipe.max_age_days || null,
      usOnly: aggCfg.jobspipe.us_only !== false,
    })]);
  }
  if (want('remoteok')) {
    tasks.push(['remoteok', fetchRemoteOK({
      requireUSFriendly: aggCfg.remoteok.require_us_friendly !== false,
    })]);
  }
  if (want('weworkremotely')) {
    tasks.push(['weworkremotely', fetchWeWorkRemotely({
      requireUSFriendly: aggCfg.weworkremotely.require_us_friendly !== false,
    })]);
  }

  if (tasks.length === 0) {
    console.log('No aggregators enabled. Configure in portals.yml under `aggregators:`.');
    return;
  }

  console.log(`Aggregator scan — ${date}`);
  console.log(`Sources enabled: ${tasks.map((t) => t[0]).join(', ')}`);
  if (dryRun) console.log('(dry run — no files will be written)\n');

  const results = await parallelMap(tasks, tasks.length, async ([name, p]) => {
    const r = await p;
    return { name, ...r };
  });

  const newOffers = [];
  const skippedOffers = [];
  let totalFound = 0;
  let totalFilteredTitle = 0;
  let totalFilteredLoc = 0;
  let totalDupes = 0;
  const errors = [];

  for (const result of results) {
    if (result.__error) {
      errors.push({ source: result.name || 'unknown', error: result.__error.message || result.__error });
      continue;
    }
    if (result.error) errors.push({ source: result.name, error: result.error });
    const jobs = result.jobs || [];
    for (const job of jobs) {
      if (job.__error) {
        errors.push(job.__error);
        continue;
      }
      totalFound++;
      if (!job.url) continue;
      if (!titleFilter(job.title)) {
        totalFilteredTitle++;
        skippedOffers.push({ ...job, status: 'skipped_title' });
        continue;
      }
      if (!locationFilter(job)) {
        totalFilteredLoc++;
        skippedOffers.push({ ...job, status: 'skipped_location' });
        continue;
      }
      if (seenUrls.has(job.url)) {
        totalDupes++;
        skippedOffers.push({ ...job, status: 'skipped_dup' });
        continue;
      }
      const key = `${(job.company || '').toLowerCase()}::${(job.title || '').toLowerCase()}`;
      if (seenCompanyRoles.has(key)) {
        totalDupes++;
        skippedOffers.push({ ...job, status: 'skipped_dup' });
        continue;
      }
      seenUrls.add(job.url);
      seenCompanyRoles.add(key);
      newOffers.push({ ...job, status: 'added' });
    }
  }

  if (!dryRun) {
    if (newOffers.length > 0) appendToPipeline(newOffers);
    const allHistory = [...newOffers, ...skippedOffers];
    if (allHistory.length > 0) appendToScanHistory(allHistory, date);
  }

  console.log(`\n${'━'.repeat(45)}`);
  console.log(`Aggregator Scan — ${date}`);
  console.log(`${'━'.repeat(45)}`);
  console.log(`Total jobs returned:   ${totalFound}`);
  console.log(`Filtered by title:     ${totalFilteredTitle} removed`);
  console.log(`Filtered by location:  ${totalFilteredLoc} removed`);
  console.log(`Duplicates:            ${totalDupes} skipped`);
  console.log(`New offers added:      ${newOffers.length}`);

  if (errors.length > 0) {
    console.log(`\nWarnings (${errors.length}):`);
    for (const e of errors) {
      console.log(`  ⚠ ${e.source || ''}: ${e.error || JSON.stringify(e)}`);
    }
  }

  if (newOffers.length > 0) {
    console.log('\nNew offers:');
    for (const o of newOffers.slice(0, 30)) {
      console.log(`  + ${o.company || '?'} | ${o.title} | ${o.location || 'N/A'} | (${o.source})`);
    }
    if (newOffers.length > 30) console.log(`  ... and ${newOffers.length - 30} more`);
    if (dryRun) console.log('\n(dry run — run without --dry-run to save results)');
  }
}

main().catch((err) => {
  console.error('Fatal:', err.message);
  process.exit(1);
});
