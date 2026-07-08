/**
 * lib/fetcher.mjs — generic HTTP fetcher with timeout and GET/POST support.
 *
 * Used by scan.mjs, scan-aggregators.mjs, scan-community.mjs.
 */

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_USER_AGENT = 'career-ops-scanner/1.0';

export async function fetchData({
  url,
  method = 'GET',
  body = null,
  headers = {},
  timeout = DEFAULT_TIMEOUT_MS,
  expect = 'auto',
} = {}) {
  if (!url) throw new Error('fetchData: url is required');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);

  try {
    const opts = {
      method,
      signal: controller.signal,
      headers: {
        Accept: 'application/json, text/xml, application/xml, application/rss+xml, text/html;q=0.9, */*;q=0.8',
        'User-Agent': DEFAULT_USER_AGENT,
        ...headers,
      },
    };

    if (body !== null && body !== undefined) {
      if (typeof body === 'string') {
        opts.body = body;
      } else {
        opts.body = JSON.stringify(body);
        if (!opts.headers['Content-Type']) {
          opts.headers['Content-Type'] = 'application/json';
        }
      }
    }

    const res = await fetch(url, opts);
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} ${res.statusText || ''}`.trim());
    }

    if (expect === 'json') return await res.json();
    if (expect === 'text') return await res.text();

    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (ct.includes('json')) return await res.json();
    if (ct.includes('xml') || ct.includes('rss')) return await res.text();
    if (ct.includes('html')) return await res.text();

    const raw = await res.text();
    try {
      return JSON.parse(raw);
    } catch {
      return raw;
    }
  } finally {
    clearTimeout(timer);
  }
}

export async function parallelMap(items, limit, fn) {
  const results = new Array(items.length);
  let cursor = 0;

  async function worker() {
    while (cursor < items.length) {
      const i = cursor++;
      try {
        results[i] = await fn(items[i], i);
      } catch (err) {
        results[i] = { __error: err };
      }
    }
  }

  const workers = Array.from({ length: Math.min(limit, items.length) }, () => worker());
  await Promise.all(workers);
  return results;
}
