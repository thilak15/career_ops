/**
 * lib/providers.mjs — ATS + big-tech custom JSON providers for scan.mjs.
 *
 * Each provider exports:
 *   - id          : string identifier (used in api_provider field of portals.yml)
 *   - detect(c)   : returns { request } if this provider handles company `c`,
 *                   otherwise null. `request` describes the HTTP call:
 *                   { url, method, body?, headers? }.
 *   - parse(res, companyName)
 *                 : turns the API response into Array<{title,url,company,location,date}>.
 *
 * Detection precedence: explicit `api_provider` in portals.yml beats URL pattern.
 *
 * US-only filtering is applied AFTER parsing, by location-filter.mjs.
 * Providers that support an at-source US lock pass it via request body/query.
 */

function safeStr(v) {
  return v == null ? '' : String(v);
}

function trimDate(s) {
  return safeStr(s).substring(0, 10);
}

// Workday returns relative strings like "Posted Today", "Posted Yesterday",
// "Posted 3 Days Ago", "Posted 30+ Days Ago". Resolve them to YYYY-MM-DD.
function resolveRelativeDate(s) {
  const str = safeStr(s).trim();
  if (!str) return '';
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) return str.substring(0, 10);

  const lower = str.toLowerCase();
  const daysAgoToDate = (days) => {
    const d = new Date(Date.now() - days * 86_400_000);
    return d.toISOString().substring(0, 10);
  };

  if (lower.includes('today')) return daysAgoToDate(0);
  if (lower.includes('yesterday')) return daysAgoToDate(1);
  const m = lower.match(/(\d+)\+?\s*days?\s*ago/);
  if (m) return daysAgoToDate(parseInt(m[1], 10));

  return '';
}

function slugCompany(name) {
  return safeStr(name).toLowerCase().replace(/[^a-z0-9]+/g, '-');
}

// ── Greenhouse ──────────────────────────────────────────────────────

export const greenhouse = {
  id: 'greenhouse',
  detect(company) {
    if (company.api_provider === 'greenhouse' && company.api) {
      return { request: { url: company.api, method: 'GET' } };
    }
    if (company.api && company.api.includes('greenhouse')) {
      return { request: { url: company.api, method: 'GET' } };
    }
    const url = company.careers_url || '';
    const m = url.match(/job-boards(\.eu)?\.greenhouse\.io\/([^/?#]+)/);
    if (m) {
      const isEu = !!m[1];
      const domain = isEu ? 'boards-api.eu.greenhouse.io' : 'boards-api.greenhouse.io';
      return {
        request: {
          url: `https://${domain}/v1/boards/${m[2]}/jobs`,
          method: 'GET',
        },
      };
    }
    return null;
  },
  parse(res, companyName) {
    const jobs = (res && res.jobs) || [];
    return jobs.map((j) => ({
      title: safeStr(j.title),
      url: safeStr(j.absolute_url),
      company: companyName,
      location: safeStr(j.location && j.location.name),
      date: trimDate(j.updated_at),
    }));
  },
};

// ── Ashby ───────────────────────────────────────────────────────────

export const ashby = {
  id: 'ashby',
  detect(company) {
    if (company.api_provider === 'ashby' && company.api) {
      return { request: { url: company.api, method: 'GET' } };
    }
    const url = company.careers_url || '';
    const m = url.match(/(?:jobs|app)\.ashbyhq\.com\/([^/?#]+)/);
    if (m) {
      return {
        request: {
          url: `https://api.ashbyhq.com/posting-api/job-board/${m[1]}?includeCompensation=true`,
          method: 'GET',
        },
      };
    }
    return null;
  },
  parse(res, companyName) {
    const jobs = (res && res.jobs) || [];
    return jobs.map((j) => ({
      title: safeStr(j.title),
      url: safeStr(j.jobUrl),
      company: companyName,
      location: safeStr(j.location),
      date: trimDate(j.publishedAt || j.updatedAt),
    }));
  },
};

// ── Lever ───────────────────────────────────────────────────────────

export const lever = {
  id: 'lever',
  detect(company) {
    if (company.api_provider === 'lever' && company.api) {
      return { request: { url: company.api, method: 'GET' } };
    }
    const url = company.careers_url || '';
    const m = url.match(/jobs\.lever\.co\/([^/?#]+)/);
    if (m) {
      return {
        request: {
          url: `https://api.lever.co/v0/postings/${m[1]}`,
          method: 'GET',
        },
      };
    }
    return null;
  },
  parse(res, companyName) {
    if (!Array.isArray(res)) return [];
    return res.map((j) => ({
      title: safeStr(j.text),
      url: safeStr(j.hostedUrl || j.applyUrl),
      company: companyName,
      location: safeStr(j.categories && j.categories.location),
      date: j.createdAt ? new Date(j.createdAt).toISOString().substring(0, 10) : '',
    }));
  },
};

// ── Workday ─────────────────────────────────────────────────────────
// CXS API: POST {tenant}.{shard}.myworkdayjobs.com/wday/cxs/{tenant}/{site}/jobs
//
// Notes:
//   - Max page size is 20 (anything higher returns HTTP 400).
//   - locationCountry facet IDs are tenant-specific, so we don't filter
//     at the API level. Instead, fetch pages and rely on the downstream
//     location_filter (US-only) to drop non-US results.
//   - Pagination handled via the generic { paginate } contract: scan.mjs
//     re-issues the request with body.offset bumped by body.limit.

const WORKDAY_PAGE_SIZE = 20;
const WORKDAY_DEFAULT_MAX_PAGES = 10; // 10 * 20 = 200 jobs per tenant by default

export const workday = {
  id: 'workday',
  detect(company) {
    const limit = WORKDAY_PAGE_SIZE;
    const buildBody = () => {
      const body = {
        limit,
        offset: 0,
        searchText: company.workday_search_text || '',
      };
      if (company.workday_facets) body.appliedFacets = company.workday_facets;
      return body;
    };

    const maxPages = company.workday_max_pages || WORKDAY_DEFAULT_MAX_PAGES;

    if (company.api_provider === 'workday' && company.api) {
      return {
        request: {
          url: company.api,
          method: 'POST',
          body: buildBody(),
          headers: { Accept: 'application/json' },
        },
        paginate: {
          mode: 'body-offset',
          offsetField: 'offset',
          step: limit,
          maxPages,
        },
      };
    }
    const url = company.careers_url || '';
    const m = url.match(/^https?:\/\/([^.]+)\.([^.]+)\.myworkdayjobs\.com\/(?:[^/]+\/)?([^/?#]+)/);
    if (m) {
      const [, tenant, shard, site] = m;
      const apiUrl = `https://${tenant}.${shard}.myworkdayjobs.com/wday/cxs/${tenant}/${site}/jobs`;
      return {
        request: {
          url: apiUrl,
          method: 'POST',
          body: buildBody(),
          headers: { Accept: 'application/json' },
        },
        paginate: {
          mode: 'body-offset',
          offsetField: 'offset',
          step: limit,
          maxPages,
        },
      };
    }
    return null;
  },
  parse(res, companyName) {
    const items = (res && (res.jobPostings || res.jobs)) || [];
    const apiUrl = res && res.__sourceUrl;
    return items.map((j) => {
      let url = '';
      if (j.externalPath) {
        if (apiUrl) {
          const m = apiUrl.match(/^(https?:\/\/[^/]+)\/wday\/cxs\/([^/]+)\/([^/]+)\/jobs/);
          if (m) {
            url = `${m[1]}/en-US/${m[3]}${j.externalPath}`;
          }
        }
        if (!url) url = `https://www.workday.com${j.externalPath}`;
      }
      return {
        title: safeStr(j.title),
        url,
        company: companyName,
        location: safeStr(j.locationsText || j.location || (j.locations && j.locations[0])),
        date: resolveRelativeDate(j.postedOn || j.startDate),
      };
    });
  },
};

// ── SmartRecruiters ─────────────────────────────────────────────────
// Public API: https://api.smartrecruiters.com/v1/companies/{slug}/postings

export const smartrecruiters = {
  id: 'smartrecruiters',
  detect(company) {
    if (company.api_provider === 'smartrecruiters' && company.api) {
      return { request: { url: company.api, method: 'GET' } };
    }
    const url = company.careers_url || '';
    const m = url.match(/(?:jobs|careers)\.smartrecruiters\.com\/([^/?#]+)/);
    if (m) {
      return {
        request: {
          url: `https://api.smartrecruiters.com/v1/companies/${m[1]}/postings?limit=100&country=us`,
          method: 'GET',
        },
      };
    }
    return null;
  },
  parse(res, companyName) {
    const items = (res && res.content) || [];
    return items.map((j) => {
      const slug = (j.company && j.company.identifier) || (res && res.companyIdentifier) || '';
      const url = j.applyUrl || (slug ? `https://jobs.smartrecruiters.com/${slug}/${j.id || j.refNumber || j.uuid || ''}` : '');
      const loc = j.location
        ? [j.location.city, j.location.region, j.location.country].filter(Boolean).join(', ')
        : '';
      return {
        title: safeStr(j.name),
        url: safeStr(url),
        company: companyName,
        location: loc,
        date: trimDate(j.releasedDate || j.createdOn),
      };
    });
  },
};

// ── Eightfold ───────────────────────────────────────────────────────
// Public API: https://{slug}.eightfold.ai/api/apply/v2/jobs

export const eightfold = {
  id: 'eightfold',
  detect(company) {
    if (company.api_provider === 'eightfold' && company.api) {
      return { request: { url: company.api, method: 'GET' } };
    }
    const url = company.careers_url || '';
    const m = url.match(/^https?:\/\/([^.]+)\.eightfold\.ai/);
    if (m) {
      const slug = m[1];
      return {
        request: {
          url: `https://${slug}.eightfold.ai/api/apply/v2/jobs?domain=${slug}.eightfold.ai&num=100&location=United%20States&start=0&pid=&Region=United%20States`,
          method: 'GET',
        },
      };
    }
    return null;
  },
  parse(res, companyName) {
    const items = (res && (res.positions || res.jobs)) || [];
    return items.map((j) => ({
      title: safeStr(j.name || j.title),
      url: safeStr(j.canonicalPositionUrl || j.url),
      company: companyName,
      location: safeStr(j.location || (j.locations && j.locations[0])),
      date: j.t_create ? new Date(j.t_create * (j.t_create > 1e12 ? 1 : 1000)).toISOString().substring(0, 10) : '',
    }));
  },
};

// ── BambooHR ────────────────────────────────────────────────────────
// Public list: https://{slug}.bamboohr.com/careers/list (JSON)

export const bamboohr = {
  id: 'bamboohr',
  detect(company) {
    if (company.api_provider === 'bamboohr' && company.api) {
      return { request: { url: company.api, method: 'GET' } };
    }
    const url = company.careers_url || '';
    const m = url.match(/^https?:\/\/([^.]+)\.bamboohr\.com\/careers/);
    if (m) {
      return {
        request: {
          url: `https://${m[1]}.bamboohr.com/careers/list`,
          method: 'GET',
          headers: { Accept: 'application/json' },
        },
      };
    }
    return null;
  },
  parse(res, companyName) {
    const items = (res && res.result) || [];
    const slug = (res && res.companySlug) || '';
    return items.map((j) => {
      const id = j.id;
      const url = j.jobOpeningShareUrl
        || (slug && id ? `https://${slug}.bamboohr.com/careers/${id}` : '');
      const loc = j.location
        ? [j.location.city, j.location.state, j.location.country, j.locationCity, j.locationState]
            .filter(Boolean).join(', ')
        : safeStr(j.locationCity || j.locationState || '');
      return {
        title: safeStr(j.jobOpeningName),
        url: safeStr(url),
        company: companyName,
        location: loc,
        date: trimDate(j.datePosted),
      };
    });
  },
};

// ── JobVite ─────────────────────────────────────────────────────────
// Public feed: https://jobs.jobvite.com/{slug}/jobs/feed.json?detailed=true

export const jobvite = {
  id: 'jobvite',
  detect(company) {
    if (company.api_provider === 'jobvite' && company.api) {
      return { request: { url: company.api, method: 'GET' } };
    }
    const url = company.careers_url || '';
    const m = url.match(/jobs\.jobvite\.com\/([^/?#]+)/);
    if (m) {
      return {
        request: {
          url: `https://jobs.jobvite.com/${m[1]}/jobs/feed.json?detailed=true`,
          method: 'GET',
        },
      };
    }
    return null;
  },
  parse(res, companyName) {
    const items = Array.isArray(res) ? res : (res && (res.jobs || res.results)) || [];
    return items.map((j) => ({
      title: safeStr(j.title || j.name),
      url: safeStr(j.url || j.applyUrl || j.jobUrl),
      company: companyName,
      location: safeStr(j.location || j.locationName),
      date: trimDate(j.date || j.postedDate || j.publishDate),
    }));
  },
};

// ── Big-tech: Microsoft Careers ─────────────────────────────────────

export const microsoftCareers = {
  id: 'microsoft-careers',
  detect(company) {
    if (company.api_provider !== 'microsoft-careers') return null;
    const url = company.api
      || 'https://gcsservices.careers.microsoft.com/search/api/v1/search?q=&lc=United%20States&l=en_us&pg=1&pgSz=100&o=Relevance&flt=true';
    return { request: { url, method: 'GET', headers: { Accept: 'application/json' } } };
  },
  parse(res, companyName) {
    const operationResult = res && res.operationResult;
    const result = operationResult && operationResult.result;
    const jobs = (result && (result.jobs || result.items)) || [];
    return jobs.map((j) => ({
      title: safeStr(j.title),
      url: j.jobId
        ? `https://jobs.careers.microsoft.com/global/en/job/${j.jobId}`
        : safeStr(j.url),
      company: companyName,
      location: safeStr(
        (j.properties && j.properties.primaryLocation)
          || (j.locations && j.locations.join(', '))
          || j.location,
      ),
      date: trimDate(j.postingDate || j.postedDate),
    }));
  },
};

// ── Big-tech: Amazon Jobs ───────────────────────────────────────────

export const amazonJobs = {
  id: 'amazon-jobs',
  detect(company) {
    if (company.api_provider !== 'amazon-jobs') return null;
    const url = company.api
      || 'https://www.amazon.jobs/en/search.json?country=USA&result_limit=100&sort=relevant';
    return { request: { url, method: 'GET' } };
  },
  parse(res, companyName) {
    const jobs = (res && res.jobs) || [];
    return jobs.map((j) => ({
      title: safeStr(j.title),
      url: j.job_path
        ? `https://www.amazon.jobs${j.job_path}`
        : safeStr(j.url),
      company: companyName,
      location: safeStr(j.normalized_location || j.location),
      date: trimDate(j.posted_date),
    }));
  },
};

// ── Big-tech: Google Careers ────────────────────────────────────────
// Google's careers site uses a JSON endpoint that has changed names over
// time. We try the most reliable current path; if 404, the user can
// override via the `api:` field in portals.yml.

export const googleCareers = {
  id: 'google-careers',
  detect(company) {
    if (company.api_provider !== 'google-careers') return null;
    const url = company.api
      || 'https://www.google.com/about/careers/applications/api/v0/jobs/?country_code=US&page_size=100&page=1';
    return { request: { url, method: 'GET' } };
  },
  parse(res, companyName) {
    const jobs = (res && (res.jobs || res.results)) || [];
    return jobs.map((j) => ({
      title: safeStr(j.title),
      url: j.apply_url
        || (j.id ? `https://www.google.com/about/careers/applications/jobs/results/${j.id}` : safeStr(j.url)),
      company: companyName,
      location: safeStr(
        (j.locations && j.locations.map((l) => l.display).filter(Boolean).join('; '))
          || j.location
          || j.locations_text,
      ),
      date: trimDate(j.publish_date || j.posted_date),
    }));
  },
};

// ── Big-tech: Apple Jobs ────────────────────────────────────────────

export const appleJobs = {
  id: 'apple-jobs',
  detect(company) {
    if (company.api_provider !== 'apple-jobs') return null;
    const url = company.api || 'https://jobs.apple.com/api/role/search';
    return {
      request: {
        url,
        method: 'POST',
        body: {
          query: '',
          filters: {
            postingpostLocation: ['postLoc-USA'],
          },
          page: 1,
          locale: 'en-us',
          sort: 'relevance',
        },
        headers: { Accept: 'application/json' },
      },
    };
  },
  parse(res, companyName) {
    const items = (res && (res.searchResults || res.results || res.req && res.req.results)) || [];
    return items.map((j) => ({
      title: safeStr(j.postingTitle || j.title),
      url: j.positionId
        ? `https://jobs.apple.com/en-us/details/${j.positionId}/`
        : safeStr(j.url),
      company: companyName,
      location: safeStr(
        (j.locations && j.locations.map((l) => l.name || l.location).filter(Boolean).join('; '))
          || j.location,
      ),
      date: trimDate(j.postDateInGMT || j.postingDate || j.postDate),
    }));
  },
};

// ── Big-tech: Meta Careers (best-effort) ────────────────────────────
// Meta uses a GraphQL persisted query; without the rotating doc_id we
// can't call it cleanly. Provide a parser that reads the public
// /jobs/?offices[0]=United+States HTML when it embeds JSON.

export const metaCareers = {
  id: 'meta-careers',
  detect(company) {
    if (company.api_provider !== 'meta-careers') return null;
    const url = company.api
      || 'https://www.metacareers.com/jobs/?offices[0]=Onsite%20Locations%3AUnited%20States&format=json';
    return { request: { url, method: 'GET' } };
  },
  parse(res, companyName) {
    if (typeof res === 'string') return [];
    const jobs = (res && (res.jobs || (res.data && res.data.job_search) || [])) || [];
    if (!Array.isArray(jobs)) return [];
    return jobs.map((j) => ({
      title: safeStr(j.title),
      url: j.id
        ? `https://www.metacareers.com/jobs/${j.id}`
        : safeStr(j.url),
      company: companyName,
      location: safeStr((j.locations && j.locations.join('; ')) || j.location),
      date: trimDate(j.posted_date),
    }));
  },
};

// ── Oracle Recruiting Cloud (ORC) ───────────────────────────────────
// Used by Oracle itself, JPMorgan Chase, and many enterprises.
// GET {host}/hcmRestApi/resources/latest/recruitingCEJobRequisitions
//     ?onlyData=true&finder=findReqs;siteNumber={site},keyword={q},limit={n}
// Response: items[0].requisitionList[{Id, Title, PostedDate, PrimaryLocation}]
// Job URL:  {host}/hcmUI/CandidateExperience/en/sites/{site}/job/{Id}

export const oraclecloud = {
  id: 'oraclecloud',
  detect(company) {
    if (company.api_provider !== 'oraclecloud' || !company.api) return null;
    return { request: { url: company.api, method: 'GET', headers: { Accept: 'application/json' } } };
  },
  parse(res, companyName) {
    const item = res && res.items && res.items[0];
    const reqs = (item && item.requisitionList) || [];

    // Derive host + siteNumber from the request URL to build job links.
    let origin = '';
    let site = '';
    const src = safeStr(res && res.__sourceUrl);
    const originMatch = src.match(/^https?:\/\/[^/]+/);
    if (originMatch) origin = originMatch[0];
    const siteMatch = src.match(/siteNumber=([A-Za-z0-9_]+)/);
    if (siteMatch) site = siteMatch[1];

    return reqs.map((j) => ({
      title: safeStr(j.Title),
      url: origin && site && j.Id
        ? `${origin}/hcmUI/CandidateExperience/en/sites/${site}/job/${j.Id}`
        : '',
      company: companyName,
      location: safeStr(j.PrimaryLocation),
      date: trimDate(j.PostedDate),
    }));
  },
};

// ── Provider registry ───────────────────────────────────────────────

export const PROVIDERS = [
  greenhouse,
  ashby,
  lever,
  workday,
  smartrecruiters,
  eightfold,
  bamboohr,
  jobvite,
  oraclecloud,
  microsoftCareers,
  amazonJobs,
  googleCareers,
  appleJobs,
  metaCareers,
];

const BY_ID = Object.fromEntries(PROVIDERS.map((p) => [p.id, p]));

export function detectProvider(company) {
  if (company.api_provider && BY_ID[company.api_provider]) {
    const detected = BY_ID[company.api_provider].detect(company);
    if (detected) return { provider: BY_ID[company.api_provider], ...detected };
  }
  for (const p of PROVIDERS) {
    const detected = p.detect(company);
    if (detected) return { provider: p, ...detected };
  }
  return null;
}

/**
 * Fetches a provider's data, transparently following its `paginate` contract
 * if present. Returns the merged response shape that the provider's parse()
 * function understands (we accumulate the items array under the same key).
 */
export async function fetchProviderData({ request, paginate }, fetchFn) {
  const first = await fetchFn(request);
  if (!paginate || !paginate.mode) return first;

  const itemsKey = pickArrayKey(first);
  if (!itemsKey) return first;
  const total = Number(first.total ?? first.totalCount ?? first.hits ?? Infinity);
  const accumulated = Array.isArray(first[itemsKey]) ? [...first[itemsKey]] : [];
  let pages = 1;

  while (pages < paginate.maxPages && accumulated.length < total) {
    const nextOffset = pages * paginate.step;
    if (nextOffset >= total) break;

    const nextRequest = cloneRequestWithOffset(request, paginate, nextOffset);
    let pageData;
    try {
      pageData = await fetchFn(nextRequest);
    } catch {
      break;
    }
    const pageItems = pageData && Array.isArray(pageData[itemsKey]) ? pageData[itemsKey] : [];
    if (pageItems.length === 0) break;
    accumulated.push(...pageItems);
    pages++;
  }

  return { ...first, [itemsKey]: accumulated };
}

function pickArrayKey(obj) {
  if (!obj || typeof obj !== 'object') return null;
  const candidates = ['jobPostings', 'jobs', 'positions', 'content', 'result', 'items', 'searchResults', 'results'];
  for (const k of candidates) {
    if (Array.isArray(obj[k])) return k;
  }
  return null;
}

function cloneRequestWithOffset(request, paginate, offset) {
  const next = {
    ...request,
    headers: { ...(request.headers || {}) },
  };
  if (paginate.mode === 'body-offset') {
    next.body = { ...(request.body || {}), [paginate.offsetField || 'offset']: offset };
  } else if (paginate.mode === 'query-offset') {
    const u = new URL(request.url);
    u.searchParams.set(paginate.offsetField || 'offset', String(offset));
    next.url = u.toString();
  } else if (paginate.mode === 'query-page') {
    const u = new URL(request.url);
    u.searchParams.set(paginate.pageField || 'page', String(Math.floor(offset / paginate.step) + 1));
    next.url = u.toString();
  }
  return next;
}

export function getProvider(id) {
  return BY_ID[id] || null;
}
