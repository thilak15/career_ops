#!/usr/bin/env node

/**
 * scan-community.mjs — US-filtered community sources.
 *
 * Two zero-key sources:
 *   - HackerNews "Who's Hiring" monthly thread (via Algolia API).
 *     Pulls all top-level comments, filters for US-relevant posts, and
 *     extracts URLs.
 *   - YC Work at a Startup public companies+roles dump.
 *     Filters out non-US locations.
 *
 * Usage:
 *   node scan-community.mjs [--dry-run] [--source hn|yc|all]
 *
 * Configure in portals.yml under `aggregators:` with `hackernews_whoshiring`
 * and `yc_workatastartup` keys.
 */

import './lib/env.mjs';
import { readFileSync, existsSync } from 'fs';
import yaml from 'js-yaml';
import { fetchData } from './lib/fetcher.mjs';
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

// ── HackerNews "Who's Hiring" ────────────────────────────────────────

async function findLatestWhosHiringThreadId() {
  // Sort by date so we always get the latest monthly thread.
  const search = await fetchData({
    url: 'https://hn.algolia.com/api/v1/search_by_date?query=Ask%20HN%3A%20Who%20is%20hiring&tags=story&hitsPerPage=20',
  });
  const hits = (search && search.hits) || [];
  const story = hits.find((h) => /^Ask HN:\s*Who is hiring\?/i.test((h.title || '').trim()));
  return story ? story.objectID : null;
}

function stripHtml(html) {
  return safeStr(html)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .trim();
}

const HN_HIRING_RX = /^([A-Za-z0-9 .&'/+\-]+)\s*\|\s*([^|]+?)\s*\|/;

function parseHnComment(comment) {
  const text = stripHtml(comment.text || '');
  if (!text) return null;
  const firstLine = text.split('\n').find((l) => l.trim()) || '';
  const headerMatch = firstLine.match(HN_HIRING_RX);
  const company = headerMatch ? headerMatch[1].trim() : (firstLine.split('|')[0] || '').trim();
  const summary = firstLine.length < 200 ? firstLine : firstLine.slice(0, 200);

  const urls = [];
  for (const m of text.matchAll(/https?:\/\/[^\s<>"')\]]+/g)) {
    urls.push(m[0]);
  }

  return { company, summary, text, urls };
}

async function fetchHnWhosHiring({ requireUSKeyword = true }) {
  const out = [];
  const errors = [];
  try {
    const id = await findLatestWhosHiringThreadId();
    if (!id) return { jobs: [], error: 'could not find latest "Who is hiring" thread' };
    const tree = await fetchData({ url: `https://hn.algolia.com/api/v1/items/${id}`, timeout: 60_000 });
    const comments = (tree && tree.children) || [];
    for (const c of comments) {
      const parsed = parseHnComment(c);
      if (!parsed) continue;
      const usOk = !requireUSKeyword || isUSFriendly(parsed.text);
      if (!usOk) continue;
      const url = parsed.urls.find(
        (u) => !/news\.ycombinator\.com|hn\.algolia\.com/.test(u),
      ) || `https://news.ycombinator.com/item?id=${c.id}`;
      out.push({
        title: parsed.summary,
        url,
        company: parsed.company || 'HN Anonymous',
        location: '', // HN posts are free-form
        date: c.created_at ? c.created_at.substring(0, 10) : '',
        source: 'hackernews-whoshiring',
      });
    }
  } catch (err) {
    errors.push({ source: 'hackernews', error: err.message });
  }
  return { jobs: out, errors };
}

// ── YC Work at a Startup ─────────────────────────────────────────────

async function fetchYCJobs({ applyLocationFilter = true }) {
  const out = [];
  // YC's job-level public API requires a logged-in session. The
  // public companies endpoint at api.ycombinator.com returns
  // company-level metadata only (no jobs). We treat each US-based
  // active company as a discovery entry so the user can investigate
  // their careers page. Companies with `regions`/`locations` clearly
  // outside the US are skipped.
  try {
    const data = await fetchData({
      url: 'https://api.ycombinator.com/v0.1/companies?status=Active',
      timeout: 60_000,
    }).catch(() => null);

    const companies = Array.isArray(data) ? data : (data && data.companies) || [];
    for (const c of companies) {
      const name = safeStr(c.name);
      const slug = safeStr(c.slug);
      const oneLiner = safeStr(c.oneLiner || c.one_liner);
      const tags = Array.isArray(c.tags) ? c.tags.join(' ') : '';
      const industries = Array.isArray(c.industries) ? c.industries.join(' ') : '';
      const locations = Array.isArray(c.locations) ? c.locations.join(', ') : safeStr(c.locations);
      const regions = Array.isArray(c.regions) ? c.regions.join(', ') : safeStr(c.regions);

      if (applyLocationFilter && locations && !isUSFriendly(`${locations} ${regions}`)) continue;
      if (!slug && !c.url) continue;

      // Synthesize a job-style entry pointing at the company. The
      // location/title is the company's pitch; downstream evaluation
      // can decide if it's worth investigating.
      out.push({
        title: oneLiner ? `${name} — ${oneLiner}` : name,
        url: safeStr(c.url) || `https://www.ycombinator.com/companies/${slug}`,
        company: name,
        location: locations || regions || '',
        date: '',
        source: 'yc-companies',
        notes: `${industries} ${tags}`.trim(),
      });
    }
  } catch (err) {
    return { jobs: out, error: err.message };
  }
  return { jobs: out };
}

// ── Main ─────────────────────────────────────────────────────────────

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const sourceFlag = args.indexOf('--source');
  const filterSource = sourceFlag !== -1 ? args[sourceFlag + 1] : 'all';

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

  const want = (name, key) =>
    (filterSource === 'all' || filterSource === name)
    && aggCfg[key]
    && aggCfg[key].enabled !== false;

  const promises = [];
  if (want('hn', 'hackernews_whoshiring')) {
    promises.push(['hackernews', fetchHnWhosHiring({
      requireUSKeyword: aggCfg.hackernews_whoshiring.require_us_keyword !== false,
    })]);
  }
  if (want('yc', 'yc_workatastartup')) {
    promises.push(['yc', fetchYCJobs({
      applyLocationFilter: aggCfg.yc_workatastartup.apply_location_filter !== false,
    })]);
  }

  if (promises.length === 0) {
    console.log('No community sources enabled.');
    return;
  }

  console.log(`Community scan — ${date}`);
  console.log(`Sources: ${promises.map((p) => p[0]).join(', ')}`);
  if (dryRun) console.log('(dry run — no files will be written)\n');

  const results = await Promise.all(promises.map(async ([name, p]) => {
    try {
      const r = await p;
      return { name, ...r };
    } catch (err) {
      return { name, error: err.message, jobs: [] };
    }
  }));

  const newOffers = [];
  const skippedOffers = [];
  let totalFound = 0;
  let totalFilteredTitle = 0;
  let totalFilteredLoc = 0;
  let totalDupes = 0;
  const errors = [];

  for (const r of results) {
    if (r.error) errors.push({ source: r.name, error: r.error });
    if (r.errors) errors.push(...r.errors);
    for (const job of r.jobs || []) {
      totalFound++;
      if (!job.url) continue;
      if (!titleFilter(job.title)) {
        totalFilteredTitle++;
        skippedOffers.push({ ...job, status: 'skipped_title' });
        continue;
      }
      if (job.location && !locationFilter(job)) {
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
  console.log(`Community Scan — ${date}`);
  console.log(`${'━'.repeat(45)}`);
  console.log(`Total entries scanned: ${totalFound}`);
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
      const summary = o.title.length > 80 ? o.title.slice(0, 77) + '...' : o.title;
      console.log(`  + ${o.company || '?'} | ${summary} | (${o.source})`);
    }
    if (newOffers.length > 30) console.log(`  ... and ${newOffers.length - 30} more`);
    if (dryRun) console.log('\n(dry run — run without --dry-run to save results)');
  }
}

main().catch((err) => {
  console.error('Fatal:', err.message);
  process.exit(1);
});
