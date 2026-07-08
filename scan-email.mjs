#!/usr/bin/env node

/**
 * scan-email.mjs — Gmail-based job alert ingestion (US-only by user setup).
 *
 * Reads emails labeled "career-ops" in the user's Gmail account, extracts
 * URLs, and adds them to data/pipeline.json. The user controls which
 * alerts get the label via Gmail filters (e.g., LinkedIn Job Alerts,
 * Indeed alerts, Otta digest). Setting up the alerts in those services
 * with US-only filters keeps the inflow US-only.
 *
 * Uses Google's OAuth 2.0 device flow (no browser callback server needed)
 * with the limited Gmail "read + modify" scope. Tokens are stored in
 * ~/.config/career-ops/gmail-token.json (gitignored).
 *
 * Usage:
 *   node scan-email.mjs --auth          # one-time OAuth flow
 *   node scan-email.mjs                 # ingest unread alerts
 *   node scan-email.mjs --dry-run       # preview without writing
 *   node scan-email.mjs --label custom  # use a different Gmail label
 *
 * Requires GMAIL_CLIENT_ID and GMAIL_CLIENT_SECRET in .env.local.
 * See docs/aggregators.md for full setup walkthrough.
 */

import './lib/env.mjs';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs';
import { join, dirname } from 'path';
import { homedir } from 'os';
import yaml from 'js-yaml';
import { fetchData } from './lib/fetcher.mjs';
import {
  loadSeenUrls,
  loadSeenCompanyRoles,
  appendToPipeline,
  appendToScanHistory,
} from './lib/pipeline-writer.mjs';
import { isUSFriendly } from './lib/location-filter.mjs';

const TOKEN_DIR = join(homedir(), '.config', 'career-ops');
const TOKEN_PATH = join(TOKEN_DIR, 'gmail-token.json');
const PORTALS_PATH = 'portals.yml';
const parseYaml = yaml.load;
const SCOPE = 'https://www.googleapis.com/auth/gmail.modify';

function ensureTokenDir() {
  mkdirSync(TOKEN_DIR, { recursive: true });
}

function readToken() {
  if (!existsSync(TOKEN_PATH)) return null;
  try {
    return JSON.parse(readFileSync(TOKEN_PATH, 'utf-8'));
  } catch {
    return null;
  }
}

function writeToken(t) {
  ensureTokenDir();
  writeFileSync(TOKEN_PATH, JSON.stringify(t, null, 2), 'utf-8');
}

// ── OAuth device flow ────────────────────────────────────────────────

async function deviceAuthFlow() {
  const clientId = process.env.GMAIL_CLIENT_ID;
  const clientSecret = process.env.GMAIL_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    console.error('GMAIL_CLIENT_ID and GMAIL_CLIENT_SECRET must be set in .env.local.');
    console.error('See docs/aggregators.md for setup instructions.');
    process.exit(1);
  }

  console.log('Starting Gmail OAuth (device flow)…');

  const startBody = new URLSearchParams({ client_id: clientId, scope: SCOPE });
  const start = await fetchData({
    url: 'https://oauth2.googleapis.com/device/code',
    method: 'POST',
    body: startBody.toString(),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  });

  console.log('\n──────────────────────────────────────');
  console.log(`1) Open: ${start.verification_url}`);
  console.log(`2) Enter the code: ${start.user_code}`);
  console.log('──────────────────────────────────────\n');
  console.log('Waiting for authorization…');

  const interval = (start.interval || 5) * 1000;
  const deadline = Date.now() + (start.expires_in || 1800) * 1000;

  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, interval));
    const body = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      device_code: start.device_code,
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
    });
    try {
      const tok = await fetchData({
        url: 'https://oauth2.googleapis.com/token',
        method: 'POST',
        body: body.toString(),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      });
      if (tok.access_token) {
        const stored = {
          access_token: tok.access_token,
          refresh_token: tok.refresh_token,
          expires_at: Date.now() + (tok.expires_in - 60) * 1000,
          token_type: tok.token_type || 'Bearer',
          scope: tok.scope || SCOPE,
        };
        writeToken(stored);
        console.log('\n✅ Authorized. Token saved to', TOKEN_PATH);
        return stored;
      }
    } catch {
      // Still pending — Google returns 4xx until the user authorizes.
      // Continue polling.
    }
  }
  console.error('Authorization timed out.');
  process.exit(1);
}

async function refreshToken(stored) {
  const clientId = process.env.GMAIL_CLIENT_ID;
  const clientSecret = process.env.GMAIL_CLIENT_SECRET;
  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: stored.refresh_token,
    grant_type: 'refresh_token',
  });
  const tok = await fetchData({
    url: 'https://oauth2.googleapis.com/token',
    method: 'POST',
    body: body.toString(),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  });
  const fresh = {
    ...stored,
    access_token: tok.access_token,
    expires_at: Date.now() + (tok.expires_in - 60) * 1000,
  };
  writeToken(fresh);
  return fresh;
}

async function ensureValidToken() {
  let stored = readToken();
  if (!stored) {
    console.error('Not authorized. Run: node scan-email.mjs --auth');
    process.exit(1);
  }
  if (Date.now() >= (stored.expires_at || 0) && stored.refresh_token) {
    stored = await refreshToken(stored);
  }
  return stored;
}

// ── Gmail API helpers ────────────────────────────────────────────────

async function gmailGet(url, token) {
  return fetchData({
    url,
    headers: { Authorization: `Bearer ${token.access_token}` },
  });
}

async function gmailPost(url, token, body) {
  return fetchData({
    url,
    method: 'POST',
    headers: { Authorization: `Bearer ${token.access_token}` },
    body,
  });
}

async function findLabelId(token, labelName) {
  const data = await gmailGet('https://gmail.googleapis.com/gmail/v1/users/me/labels', token);
  const label = (data.labels || []).find((l) => l.name === labelName);
  return label ? label.id : null;
}

async function listMessages(token, labelId, query) {
  const params = new URLSearchParams({
    maxResults: '50',
    q: query || 'is:unread',
  });
  if (labelId) params.append('labelIds', labelId);
  const data = await gmailGet(
    `https://gmail.googleapis.com/gmail/v1/users/me/messages?${params.toString()}`,
    token,
  );
  return data.messages || [];
}

async function getMessageBody(token, id) {
  const data = await gmailGet(
    `https://gmail.googleapis.com/gmail/v1/users/me/messages/${id}?format=full`,
    token,
  );
  return data;
}

function decodeBase64Url(s) {
  if (!s) return '';
  const padded = s.replace(/-/g, '+').replace(/_/g, '/');
  return Buffer.from(padded, 'base64').toString('utf-8');
}

function extractBody(message) {
  const collect = (part, into) => {
    if (!part) return;
    if (part.body && part.body.data) {
      into.push(decodeBase64Url(part.body.data));
    }
    if (Array.isArray(part.parts)) for (const p of part.parts) collect(p, into);
  };
  const chunks = [];
  collect(message.payload, chunks);
  return chunks.join('\n');
}

function extractHeaders(message) {
  const out = {};
  const headers = message?.payload?.headers || [];
  for (const h of headers) {
    out[h.name.toLowerCase()] = h.value;
  }
  return out;
}

const KNOWN_JOB_DOMAINS = [
  'linkedin.com/jobs/view/',
  'linkedin.com/jobs/collections/',
  'indeed.com/viewjob',
  'indeed.com/cmp/',
  'glassdoor.com/job-listing',
  'glassdoor.com/Job/',
  'lever.co/',
  'greenhouse.io/',
  'ashbyhq.com/',
  'myworkdayjobs.com/',
  'smartrecruiters.com/',
  'eightfold.ai/',
  'bamboohr.com/careers',
  'jobvite.com/',
  'metacareers.com/jobs',
  'jobs.apple.com/',
  'amazon.jobs/',
  'careers.microsoft.com/',
  'careers.google.com/',
  'workatastartup.com/',
  'wellfound.com/jobs/',
  'angellist.com/jobs/',
];

function looksLikeJobUrl(url) {
  const u = url.toLowerCase();
  return KNOWN_JOB_DOMAINS.some((d) => u.includes(d));
}

function extractCandidateUrls(text) {
  const urls = new Set();
  for (const m of text.matchAll(/https?:\/\/[^\s<>"')\]]+/g)) {
    let url = m[0];
    // Strip trailing punctuation common in plaintext emails.
    url = url.replace(/[).,;]+$/, '');
    if (looksLikeJobUrl(url)) urls.add(url);
  }
  return [...urls];
}

async function markRead(token, messageId) {
  return gmailPost(
    `https://gmail.googleapis.com/gmail/v1/users/me/messages/${messageId}/modify`,
    token,
    { removeLabelIds: ['UNREAD'] },
  );
}

// ── Main ─────────────────────────────────────────────────────────────

async function main() {
  const args = process.argv.slice(2);

  if (args.includes('--auth')) {
    await deviceAuthFlow();
    return;
  }

  const dryRun = args.includes('--dry-run');
  const labelFlag = args.indexOf('--label');
  const overrideLabel = labelFlag !== -1 ? args[labelFlag + 1] : null;

  let labelName = overrideLabel || 'career-ops';
  let usFilterEnabled = true;
  if (existsSync(PORTALS_PATH)) {
    const config = parseYaml(readFileSync(PORTALS_PATH, 'utf-8'));
    const aggCfg = (config && config.aggregators && config.aggregators.gmail) || {};
    if (!overrideLabel && aggCfg.label) labelName = aggCfg.label;
    if (aggCfg.us_filter === false) usFilterEnabled = false;
    if (aggCfg.enabled === false && !args.includes('--force')) {
      console.log('Gmail ingestion is disabled in portals.yml. Pass --force to override.');
      return;
    }
  }

  const token = await ensureValidToken();
  const labelId = await findLabelId(token, labelName);
  if (!labelId) {
    console.error(`Gmail label "${labelName}" not found. Create it and apply a filter to your job alerts.`);
    process.exit(1);
  }

  console.log(`Reading unread emails labeled "${labelName}"…`);
  const messages = await listMessages(token, labelId, 'is:unread');
  console.log(`Found ${messages.length} unread message(s).`);

  const seenUrls = loadSeenUrls();
  const seenCompanyRoles = loadSeenCompanyRoles();
  const date = new Date().toISOString().slice(0, 10);

  const newOffers = [];
  const skippedOffers = [];
  let totalUrls = 0;
  let totalUSFiltered = 0;
  let totalDupes = 0;
  const processedMessageIds = [];

  for (const meta of messages) {
    const msg = await getMessageBody(token, meta.id);
    const headers = extractHeaders(msg);
    const subject = headers.subject || '';
    const sender = headers.from || '';
    const body = extractBody(msg);
    const fullText = `${subject}\n${body}`;

    if (usFilterEnabled && !isUSFriendly(fullText)) {
      totalUSFiltered++;
      continue;
    }

    const urls = extractCandidateUrls(fullText);
    totalUrls += urls.length;

    for (const url of urls) {
      if (seenUrls.has(url)) {
        totalDupes++;
        skippedOffers.push({ url, source: 'gmail', status: 'skipped_dup', title: subject, company: sender });
        continue;
      }
      seenUrls.add(url);
      newOffers.push({
        url,
        title: subject || url,
        company: sender.replace(/<[^>]+>/g, '').trim() || 'Email Alert',
        location: '',
        date,
        source: 'gmail',
        status: 'added',
      });
    }
    processedMessageIds.push(meta.id);
  }

  if (!dryRun) {
    if (newOffers.length > 0) appendToPipeline(newOffers);
    const allHistory = [...newOffers, ...skippedOffers];
    if (allHistory.length > 0) appendToScanHistory(allHistory, date);
    for (const id of processedMessageIds) {
      try {
        await markRead(token, id);
      } catch (err) {
        console.warn(`could not mark ${id} read: ${err.message}`);
      }
    }
  }

  console.log(`\n${'━'.repeat(45)}`);
  console.log(`Email Scan — ${date}`);
  console.log(`${'━'.repeat(45)}`);
  console.log(`Messages processed:    ${messages.length}`);
  console.log(`Skipped non-US:        ${totalUSFiltered}`);
  console.log(`URLs extracted:        ${totalUrls}`);
  console.log(`Duplicates:            ${totalDupes}`);
  console.log(`New offers added:      ${newOffers.length}`);

  if (newOffers.length > 0) {
    console.log('\nNew offers:');
    for (const o of newOffers.slice(0, 30)) {
      console.log(`  + ${o.title.slice(0, 80)}\n      ${o.url}`);
    }
    if (newOffers.length > 30) console.log(`  ... and ${newOffers.length - 30} more`);
    if (dryRun) console.log('\n(dry run — run without --dry-run to save results and mark emails read)');
  }
}

main().catch((err) => {
  console.error('Fatal:', err.message);
  process.exit(1);
});
