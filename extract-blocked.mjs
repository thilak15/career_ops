#!/usr/bin/env node

/**
 * extract-blocked.mjs — last-resort stealth-browser JD extractor.
 *
 * For job pages that block default Playwright (Workday tenants behind
 * Cloudflare, Glassdoor, Indeed, public LinkedIn /jobs/view, generic
 * anti-bot pages). Uses lib/browser.mjs which transparently routes
 * through Obscura when running, otherwise playwright-extra + stealth
 * plugin.
 *
 * Usage:
 *   node extract-blocked.mjs <url> [--save jds/<file>.md] [--print]
 *   node extract-blocked.mjs --file urls.txt
 *
 * LinkedIn is gated behind LINKEDIN_OPT_IN=1 in .env.local. Even with
 * the opt-in, only public /jobs/view/{id} URLs are accepted; any other
 * LinkedIn path is rejected to avoid auth-walled / personalized pages.
 */

import './lib/env.mjs';
import { writeFileSync, mkdirSync, readFileSync, existsSync } from 'fs';
import { dirname } from 'path';
import { getBrowser } from './lib/browser.mjs';

const LINKEDIN_THROTTLE_MS = 5_000;
const LINKEDIN_DAILY_CAP = 30;
const LINKEDIN_STATE_PATH = '.career-ops-linkedin-state.json';
const NAV_TIMEOUT_MS = 30_000;
const HYDRATE_DELAY_MS = 2_500;

const HOSTS = [
  {
    id: 'workday',
    match: /myworkdayjobs\.com/i,
    selector: '[data-automation-id="jobPostingDescription"]',
    fallbackSelector: 'main',
    waitFor: '[data-automation-id="jobPostingHeader"]',
  },
  {
    id: 'glassdoor',
    match: /glassdoor\.com\/(job-listing|Job)/i,
    selector: '[data-test="jobDescriptionContent"], #JobDescriptionContainer',
    fallbackSelector: 'main',
    waitFor: 'h1',
  },
  {
    id: 'indeed',
    match: /indeed\.com\/(viewjob|cmp|jobs)/i,
    selector: '#jobDescriptionText',
    fallbackSelector: 'main',
    waitFor: 'h1',
  },
  {
    id: 'linkedin-public',
    match: /linkedin\.com\/jobs\/view\//i,
    selector: '.show-more-less-html__markup, .description__text, .jobs-description-content__text',
    fallbackSelector: 'main',
    waitFor: 'section.show-more-less-html, h1',
    requiresOptIn: true,
  },
  {
    id: 'generic',
    match: /.*/i,
    selector: 'main, article, [role="main"]',
    fallbackSelector: 'body',
    waitFor: null,
  },
];

function detectHost(url) {
  for (const h of HOSTS) {
    if (h.match.test(url)) return h;
  }
  return HOSTS[HOSTS.length - 1];
}

function isPublicLinkedInJobsView(url) {
  try {
    const u = new URL(url);
    if (u.host !== 'www.linkedin.com' && u.host !== 'linkedin.com') return false;
    if (!/^\/jobs\/view\/\d+/.test(u.pathname)) return false;
    return true;
  } catch {
    return false;
  }
}

function loadLinkedInState() {
  if (!existsSync(LINKEDIN_STATE_PATH)) {
    return { date: '', count: 0, lastFetchAt: 0 };
  }
  try {
    return JSON.parse(readFileSync(LINKEDIN_STATE_PATH, 'utf-8'));
  } catch {
    return { date: '', count: 0, lastFetchAt: 0 };
  }
}

function saveLinkedInState(state) {
  writeFileSync(LINKEDIN_STATE_PATH, JSON.stringify(state, null, 2), 'utf-8');
}

async function throttleLinkedIn() {
  const today = new Date().toISOString().slice(0, 10);
  const state = loadLinkedInState();
  if (state.date !== today) {
    state.date = today;
    state.count = 0;
  }
  if (state.count >= LINKEDIN_DAILY_CAP) {
    throw new Error(
      `LinkedIn daily cap (${LINKEDIN_DAILY_CAP}) reached. Resets at midnight local.`,
    );
  }
  const now = Date.now();
  const wait = Math.max(0, LINKEDIN_THROTTLE_MS - (now - (state.lastFetchAt || 0)));
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  state.count += 1;
  state.lastFetchAt = Date.now();
  saveLinkedInState(state);
}

function ensureLinkedInAllowed(url) {
  if (process.env.LINKEDIN_OPT_IN !== '1') {
    throw new Error(
      'LinkedIn extraction requires LINKEDIN_OPT_IN=1 in .env.local. Read docs/stealth.md before enabling.',
    );
  }
  if (!isPublicLinkedInJobsView(url)) {
    throw new Error(
      'Only public LinkedIn /jobs/view/{id} URLs are allowed. Reject any other LinkedIn path.',
    );
  }
}

async function extractFromPage(page, host) {
  await page.waitForTimeout(HYDRATE_DELAY_MS);
  if (host.waitFor) {
    await page.waitForSelector(host.waitFor, { timeout: 10_000 }).catch(() => {});
  }

  const title = await page.evaluate(() => {
    const h = document.querySelector('h1, [data-automation-id="jobPostingHeader"]');
    return h ? h.innerText.trim() : (document.title || '').replace(/\s*\|\s*.+$/, '').trim();
  });

  const body = await page.evaluate((sel) => {
    const tryEl = (s) => {
      if (!s) return '';
      const els = document.querySelectorAll(s);
      return Array.from(els).map((e) => e.innerText).join('\n\n').trim();
    };
    return tryEl(sel.primary) || tryEl(sel.fallback) || (document.body && document.body.innerText) || '';
  }, { primary: host.selector, fallback: host.fallbackSelector });

  const company = await page.evaluate(() => {
    const meta = document.querySelector('meta[property="og:site_name"]')
      || document.querySelector('meta[name="application-name"]');
    if (meta && meta.content) return meta.content.trim();
    const cnd = document.querySelector('[data-automation-id="company-name"], .topcard__org-name-link');
    return cnd ? cnd.innerText.trim() : '';
  });

  const location = await page.evaluate(() => {
    const cnd = document.querySelector(
      '[data-automation-id="locations"], [data-test="job-location"], .topcard__flavor--bullet',
    );
    return cnd ? cnd.innerText.trim() : '';
  });

  return { title, company, location, body };
}

function slugify(s) {
  return String(s)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

function buildMarkdown({ url, host, title, company, location, body }) {
  const lines = [
    `# ${title || '(untitled)'}`,
    '',
    `**Source:** ${host.id} (extract-blocked.mjs)`,
    company ? `**Company:** ${company}` : null,
    location ? `**Location:** ${location}` : null,
    `**URL:** ${url}`,
    `**Extracted:** ${new Date().toISOString()}`,
    '',
    '---',
    '',
    body || '_(no body extracted)_',
  ].filter((l) => l !== null);
  return lines.join('\n');
}

async function processUrl({ url, savePath, printOnly }) {
  if (/linkedin\.com/i.test(url)) {
    ensureLinkedInAllowed(url);
    await throttleLinkedIn();
  }

  const host = detectHost(url);
  if (host.requiresOptIn && process.env.LINKEDIN_OPT_IN !== '1') {
    throw new Error('this host requires LINKEDIN_OPT_IN=1');
  }

  const { context, isObscura, close } = await getBrowser({ stealth: true });
  const page = await context.newPage();
  let result;
  try {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: NAV_TIMEOUT_MS });
    result = await extractFromPage(page, host);
  } finally {
    try { await page.close(); } catch { /* */ }
    try { await close(); } catch { /* */ }
  }

  const md = buildMarkdown({ url, host, ...result });
  if (printOnly) {
    process.stdout.write(md + '\n');
  } else {
    const outPath = savePath
      || `jds/${slugify(result.company || 'unknown')}-${slugify(result.title || 'role')}.md`;
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, md, 'utf-8');
    console.log(`✅ ${host.id}${isObscura ? ' (obscura)' : ''}: ${url}`);
    console.log(`   → ${outPath}  (${(md.length / 1024).toFixed(1)} KB)`);
  }
  return { ok: true, host: host.id, outPath: printOnly ? null : (savePath || `jds/...`) };
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length === 0 || args[0] === '--help' || args[0] === '-h') {
    console.error('Usage: node extract-blocked.mjs <url> [--save path.md] [--print]');
    console.error('       node extract-blocked.mjs --file urls.txt');
    process.exit(1);
  }

  let urls = [];
  let savePath = null;
  let printOnly = false;

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--save') savePath = args[++i];
    else if (a === '--print') printOnly = true;
    else if (a === '--file') {
      const text = readFileSync(args[++i], 'utf-8');
      urls.push(...text.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#')));
    } else if (/^https?:\/\//.test(a)) {
      urls.push(a);
    }
  }

  if (urls.length === 0) {
    console.error('No URLs provided.');
    process.exit(1);
  }

  let ok = 0;
  let fail = 0;
  // Sequential — same project rule as Playwright today (never two browsers in parallel).
  for (const url of urls) {
    try {
      await processUrl({ url, savePath: urls.length === 1 ? savePath : null, printOnly });
      ok++;
    } catch (err) {
      fail++;
      console.error(`❌ ${url}: ${err.message}`);
    }
  }
  if (fail > 0) process.exit(1);
}

main().catch((err) => {
  console.error('Fatal:', err.message);
  process.exit(1);
});
