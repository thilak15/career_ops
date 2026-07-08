#!/usr/bin/env node

/**
 * scan.mjs — Zero-token portal scanner (US-only).
 *
 * Fetches public ATS APIs (Greenhouse, Ashby, Lever, Workday,
 * SmartRecruiters, Eightfold, BambooHR, JobVite) and big-tech custom
 * JSON endpoints (Google, Apple, Microsoft, Amazon, Meta) directly,
 * applies title + location filters from portals.yml, deduplicates
 * against existing history, and appends new offers to data/pipeline.json
 * and data/scan-history.tsv.
 *
 * Zero Claude API tokens — pure HTTP + JSON.
 *
 * Usage:
 *   node scan.mjs                  # scan all enabled companies
 *   node scan.mjs --dry-run        # preview without writing files
 *   node scan.mjs --company Cohere # scan a single company
 *   node scan.mjs --max-age 7     # only keep jobs posted in the last 7 days
 */

import { readFileSync, existsSync } from 'fs';
import yaml from 'js-yaml';
import { fetchData, parallelMap } from './lib/fetcher.mjs';
import { detectProvider, fetchProviderData } from './lib/providers.mjs';
import { buildTitleFilter, buildLocationFilter } from './lib/location-filter.mjs';
import {
  loadSeenUrls,
  loadSeenCompanyRoles,
  appendToPipeline,
  appendToScanHistory,
} from './lib/pipeline-writer.mjs';

const parseYaml = yaml.load;
const PORTALS_PATH = 'portals.yml';
const CONCURRENCY = 10;

async function singleFetch(request) {
  const data = await fetchData({
    url: request.url,
    method: request.method || 'GET',
    body: request.body,
    headers: request.headers,
  });
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    data.__sourceUrl = request.url;
  }
  return data;
}

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const companyFlag = args.indexOf('--company');
  const filterCompany = companyFlag !== -1 ? args[companyFlag + 1]?.toLowerCase() : null;
  const maxAgeFlag = args.indexOf('--max-age');
  const maxAgeDays = maxAgeFlag !== -1 ? parseInt(args[maxAgeFlag + 1], 10) : null;
  const postedCutoff =
    maxAgeDays && maxAgeDays > 0 ? Date.now() - maxAgeDays * 86_400_000 : null;

  if (!existsSync(PORTALS_PATH)) {
    console.error('Error: portals.yml not found. Run onboarding first.');
    process.exit(1);
  }

  const config = parseYaml(readFileSync(PORTALS_PATH, 'utf-8'));
  const companies = config.tracked_companies || [];
  const titleFilter = buildTitleFilter(config.title_filter);
  const locationFilter = buildLocationFilter(config.location_filter);

  const targets = companies
    .filter((c) => c.enabled !== false)
    .filter((c) => !filterCompany || c.name.toLowerCase().includes(filterCompany))
    .map((c) => {
      const detected = detectProvider(c);
      return detected
        ? { ...c, _provider: detected.provider, _request: detected.request, _paginate: detected.paginate }
        : { ...c, _provider: null };
    })
    .filter((c) => c._provider !== null);

  const skippedCount = companies.filter((c) => c.enabled !== false).length - targets.length;

  console.log(`Scanning ${targets.length} companies via API (${skippedCount} skipped — no API detected)`);
  if (postedCutoff) console.log(`Only keeping jobs posted in the last ${maxAgeDays} day(s)`);
  if (dryRun) console.log('(dry run — no files will be written)\n');

  const seenUrls = loadSeenUrls();
  const seenCompanyRoles = loadSeenCompanyRoles();

  const date = new Date().toISOString().slice(0, 10);
  let totalFound = 0;
  let totalFilteredTitle = 0;
  let totalFilteredLoc = 0;
  let totalFilteredAge = 0;
  let totalDupes = 0;
  const newOffers = [];
  const skippedOffers = [];
  const errors = [];

  await parallelMap(targets, CONCURRENCY, async (company) => {
    const provider = company._provider;
    const request = company._request;
    const paginate = company._paginate;
    try {
      const response = await fetchProviderData({ request, paginate }, singleFetch);
      if (response && typeof response === 'object') response.__sourceUrl = request.url;
      const jobs = provider.parse(response, company.name);
      totalFound += jobs.length;

      for (const job of jobs) {
        if (!job.url) continue;
        if (!titleFilter(job.title)) {
          totalFilteredTitle++;
          skippedOffers.push({ ...job, source: `${provider.id}-api`, status: 'skipped_title' });
          continue;
        }
        if (!locationFilter(job)) {
          totalFilteredLoc++;
          skippedOffers.push({ ...job, source: `${provider.id}-api`, status: 'skipped_location' });
          continue;
        }
        if (postedCutoff) {
          const posted = job.date ? Date.parse(job.date) : NaN;
          if (Number.isNaN(posted) || posted < postedCutoff) {
            totalFilteredAge++;
            skippedOffers.push({ ...job, source: `${provider.id}-api`, status: 'skipped_age' });
            continue;
          }
        }
        if (seenUrls.has(job.url)) {
          totalDupes++;
          skippedOffers.push({ ...job, source: `${provider.id}-api`, status: 'skipped_dup' });
          continue;
        }
        const key = `${(job.company || '').toLowerCase()}::${(job.title || '').toLowerCase()}`;
        if (seenCompanyRoles.has(key)) {
          totalDupes++;
          skippedOffers.push({ ...job, source: `${provider.id}-api`, status: 'skipped_dup' });
          continue;
        }
        seenUrls.add(job.url);
        seenCompanyRoles.add(key);
        newOffers.push({ ...job, source: `${provider.id}-api`, status: 'added' });
      }
    } catch (err) {
      errors.push({ company: company.name, provider: provider.id, error: err.message });
    }
  });

  if (!dryRun) {
    if (newOffers.length > 0) appendToPipeline(newOffers);
    const allHistory = [...newOffers, ...skippedOffers];
    if (allHistory.length > 0) appendToScanHistory(allHistory, date);
  }

  console.log(`\n${'━'.repeat(45)}`);
  console.log(`Portal Scan — ${date}`);
  console.log(`${'━'.repeat(45)}`);
  console.log(`Companies scanned:     ${targets.length}`);
  console.log(`Total jobs found:      ${totalFound}`);
  console.log(`Filtered by title:     ${totalFilteredTitle} removed`);
  console.log(`Filtered by location:  ${totalFilteredLoc} removed`);
  if (postedCutoff) console.log(`Filtered by age:       ${totalFilteredAge} removed (older than ${maxAgeDays}d or undated)`);
  console.log(`Duplicates:            ${totalDupes} skipped`);
  console.log(`New offers added:      ${newOffers.length}`);

  if (errors.length > 0) {
    console.log(`\nScan Warnings (${errors.length}):`);
    for (const e of errors) {
      const hint = e.error.includes('404')
        ? ' — (The company likely migrated to a new ATS platform or removed this board)'
        : '';
      console.log(`  ⚠ ${e.company} [${e.provider}]: ${e.error}${hint}`);
    }
  }

  if (newOffers.length > 0) {
    console.log('\nNew offers:');
    for (const o of newOffers) {
      console.log(`  + ${o.company} | ${o.title} | ${o.location || 'N/A'}`);
    }
    if (dryRun) {
      console.log('\n(dry run — run without --dry-run to save results)');
    } else {
      console.log(`\nResults saved to data/pipeline.json and data/scan-history.tsv`);
    }
  }

  console.log(`\n→ Run /career-ops pipeline to evaluate new offers.`);
}

main().catch((err) => {
  console.error('Fatal:', err.message);
  process.exit(1);
});
