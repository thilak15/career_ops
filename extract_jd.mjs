#!/usr/bin/env node

/**
 * extract_jd.mjs — generic JD extractor for any single URL.
 *
 * Uses lib/browser.mjs (stealth-first when requested), navigates,
 * waits for networkidle, then dumps innerText of main/article/body.
 * For anti-bot-heavy sites (Workday/Glassdoor/Indeed/public LinkedIn),
 * use extract-blocked.mjs instead — it has per-host selectors.
 *
 * Usage:
 *   node extract_jd.mjs <url>                    # print to stdout
 *   node extract_jd.mjs <url> --output jds/x.md  # save markdown
 *   node extract_jd.mjs <url> --stealth          # use stealth plugin
 */

import './lib/env.mjs';
import { writeFileSync, mkdirSync } from 'fs';
import { dirname } from 'path';
import { getBrowser } from './lib/browser.mjs';

function slugify(s, max = 80) {
  return String(s)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max);
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length === 0 || args[0] === '--help' || args[0] === '-h') {
    console.error('Usage: node extract_jd.mjs <url> [--output path.md] [--stealth]');
    process.exit(1);
  }

  let url = null;
  let output = null;
  let stealth = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--output' || a === '-o') output = args[++i];
    else if (a === '--stealth') stealth = true;
    else if (/^https?:\/\//.test(a)) url = a;
  }

  if (!url) {
    console.error('No URL provided.');
    process.exit(1);
  }

  const { context, isObscura, close } = await getBrowser({ stealth });
  const page = await context.newPage();
  let title = '';
  let content = '';
  try {
    await page.goto(url, { waitUntil: 'networkidle', timeout: 45_000 });
    title = (await page.title()).replace(/\s*\|\s*.+$/, '').trim();
    content = await page.evaluate(() => {
      const main = document.querySelector('main, article, [role="main"]') || document.body;
      return (main && main.innerText) || '';
    });
  } finally {
    try { await page.close(); } catch { /* */ }
    try { await close(); } catch { /* */ }
  }

  const md = [
    `# ${title || '(untitled)'}`,
    '',
    `**URL:** ${url}`,
    `**Extracted:** ${new Date().toISOString()}${isObscura ? ' (obscura)' : ''}`,
    '',
    '---',
    '',
    content || '_(empty page)_',
  ].join('\n');

  if (output) {
    mkdirSync(dirname(output), { recursive: true });
    writeFileSync(output, md, 'utf-8');
    console.log(`✅ Saved JD to ${output} (${(md.length / 1024).toFixed(1)} KB)`);
  } else {
    process.stdout.write(md + '\n');
  }
}

main().catch((err) => {
  console.error('Fatal:', err.message);
  process.exit(1);
});
