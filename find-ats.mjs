import { readFileSync, writeFileSync } from 'fs';
import yaml from 'js-yaml';
import https from 'https';
import http from 'http';

function fetchUrl(url) {
  return new Promise((resolve) => {
    const lib = url.startsWith('https') ? https : http;
    const req = lib.get(url, { headers: { 'User-Agent': 'Mozilla/5.0' }, timeout: 10000 }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
         resolve(fetchUrl(new URL(res.headers.location, url).href));
         return;
      }
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => resolve({ status: res.statusCode, data }));
    });
    req.on('error', () => resolve({ status: 0, data: '' }));
    req.on('timeout', () => { req.abort(); resolve({ status: 0, data: '' }); });
  });
}

function detectApi(url) {
  if (!url) return null;
  if (url.match(/(?:jobs|app)\.ashbyhq\.com\/([^/?#]+)/)) return 'ashby';
  if (url.match(/jobs\.lever\.co\/([^/?#]+)/)) return 'lever';
  if (url.match(/job-boards(\.eu)?\.greenhouse\.io\/([^/?#]+)/)) return 'greenhouse';
  if (url.match(/boards\.greenhouse\.io\/([^/?#]+)/)) return 'greenhouse';
  return null;
}

async function run() {
  const file = readFileSync('portals.yml', 'utf-8');
  const data = yaml.load(file);
  
  let updated = 0;
  
  for (const comp of data.tracked_companies) {
    const url = comp.api || comp.careers_url;
    const type = detectApi(url);
    
    // Check if it's currently returning 404 or not detected
    let needsFix = (!type);
    
    if (type) {
       // Validate current API
       let testUrl = '';
       let board = '';
       if (type === 'ashby') {
          board = url.match(/(?:jobs|app)\.ashbyhq\.com\/([^/?#]+)/)[1];
          testUrl = `https://api.ashbyhq.com/posting-api/job-board/${board}?includeCompensation=true`;
       } else if (type === 'lever') {
          board = url.match(/jobs\.lever\.co\/([^/?#]+)/)[1];
          testUrl = `https://api.lever.co/v0/postings/${board}`;
       } else if (type === 'greenhouse') {
          const match = url.match(/(?:job-boards|boards)(\.eu)?\.greenhouse\.io\/([^/?#]+)/);
          board = match[2];
          const isEu = !!match[1];
          testUrl = `https://${isEu ? 'boards-api.eu.greenhouse.io' : 'boards-api.greenhouse.io'}/v1/boards/${board}/jobs`;
       }
       
       if (testUrl) {
          const res = await fetchUrl(testUrl);
          if (res.status === 404 || res.status === 0) needsFix = true;
       }
    }
    
    if (needsFix) {
       console.log(`[!] Searching ATS for ${comp.name} ...`);
       // Try searching their careers_url HTML for iframe or links
       let html = '';
       if (comp.careers_url && !comp.careers_url.includes('jobs.ashbyhq') && !comp.careers_url.includes('greenhouse')) {
          const res = await fetchUrl(comp.careers_url);
          html = res.data;
       } else {
          // If the careers_url itself WAS the broken ATS, try hitting company homepage
          const domain = comp.name.toLowerCase().replace(/[^a-z0-9]/g, '') + '.com';
          const res = await fetchUrl(`https://${domain}/careers`);
          html = res.data;
       }
       
       const ashby = html.match(/https:\/\/(?:jobs|app)\.ashbyhq\.com\/[^/?#"']+/);
       const gh = html.match(/https:\/\/(?:boards|job-boards|boards-api)\.greenhouse\.io\/[^/?#"']+/);
       const lever = html.match(/https:\/\/jobs\.lever\.co\/[^/?#"']+/);
       
       let newUrl = null;
       if (ashby) newUrl = ashby[0];
       else if (gh) newUrl = gh[0];
       else if (lever) newUrl = lever[0];
       
       if (newUrl) {
         console.log(`  => Found new ATS: ${newUrl}`);
         comp.careers_url = newUrl;
         updated++;
       } else {
         console.log(`  => Still no ATS found (likely Workday, custom, or blocked)`);
       }
    }
  }
  
  if (updated > 0) {
     writeFileSync('portals.yml', yaml.dump(data), 'utf-8');
     console.log(`\nUpdated ${updated} companies in portals.yml!`);
  } else {
     console.log('\nCould not automatically find new ATS endpoints.');
  }
}

run();
