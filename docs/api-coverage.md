# API Coverage Matrix

Status of each provider supported by `scan.mjs` (Workstream 1 of the Discovery Expansion). All entries target US postings only.

Run `node scan.mjs --dry-run --company "<name>"` to verify any individual entry.

## ATS providers

| Provider | Status | Endpoint pattern | Notes |
|---|---|---|---|
| **Greenhouse** | ✅ verified | `https://boards-api.greenhouse.io/v1/boards/{slug}/jobs` | Pre-existing; .eu domain auto-detected |
| **Ashby** | ✅ verified | `https://api.ashbyhq.com/posting-api/job-board/{slug}?includeCompensation=true` | Pre-existing |
| **Lever** | ✅ verified | `https://api.lever.co/v0/postings/{slug}` | Pre-existing |
| **Workday** | ✅ verified (NVIDIA, Salesforce, Adobe, Disney) | `POST {tenant}.{shard}.myworkdayjobs.com/wday/cxs/{tenant}/{site}/jobs` | Max page size = 20. Default pagination = 10 pages (200 jobs). Override via `workday_max_pages` per company. Location facet IDs are tenant-specific so we don't filter at API level — `location_filter` in `portals.yml` drops non-US results. |
| **SmartRecruiters** | 🟡 best-effort | `GET https://api.smartrecruiters.com/v1/companies/{slug}/postings?limit=100&country=us` | Public API; `slug` must match SmartRecruiters company identifier exactly (case-sensitive). Test before enabling new entries. |
| **Eightfold** | 🟡 best-effort | `GET https://{slug}.eightfold.ai/api/apply/v2/jobs?domain={slug}.eightfold.ai&num=100&location=United%20States` | Some tenants restrict the public API. Test per-tenant. |
| **BambooHR** | 🟡 best-effort | `GET https://{slug}.bamboohr.com/careers/list` | Public list JSON. Used mostly by US SMBs. |
| **JobVite** | 🟡 best-effort | `GET https://jobs.jobvite.com/{slug}/jobs/feed.json?detailed=true` | Some tenants only expose RSS, not JSON. |

## Big-tech custom JSON

All disabled by default in `portals.yml`. Enable after running `node scan.mjs --dry-run --company "<name>"` and confirming non-empty results.

| Provider | Status (from this network) | Endpoint | Notes |
|---|---|---|---|
| **Amazon** | ✅ verified | `GET https://www.amazon.jobs/en/search.json?country=USA&result_limit=100&sort=relevant` | Returns 10K+ US results. Verified working. Already enabled. |
| **Microsoft** | ⚠️ TLS routing issue | `GET https://gcsservices.careers.microsoft.com/search/api/v1/search?...` | Returns `ERR_TLS_CERT_ALTNAME_INVALID` from this user's network — Microsoft's CDN routes to `*.azureedge.net` which doesn't have the careers hostname in the cert SAN. May work from other networks/regions. Disabled by default. |
| **Apple** | 🟡 needs verification | `POST https://jobs.apple.com/api/role/search` | POST body filter shape (`postLoc-USA`) is best-effort — Apple changes this periodically. Disabled by default. |
| **Google** | 🟡 needs verification | `GET https://www.google.com/about/careers/applications/api/v0/jobs/?country_code=US&page_size=100&page=1` | Endpoint name has changed historically (was `/api/v3/search/`). If 404, inspect the network tab on `careers.google.com` and update the `api:` field in `portals.yml`. Disabled by default. |
| **Meta** | ⚠️ requires GraphQL persisted-query hash | `GET https://www.metacareers.com/jobs/?offices[0]=Onsite%20Locations%3AUnited%20States&format=json` | Public HTML page, not real JSON; the GraphQL backing API needs a rotating `doc_id`. Best-effort parser; expect 0 results until proper persisted-query is wired up. Disabled by default. |

## How to add a new company

1. Find its careers URL (the page with the job listings).
2. Add an entry to `tracked_companies:` in `portals.yml`. Examples in the file.
3. If the URL matches a known platform (Greenhouse/Ashby/Lever/Workday/etc.), `scan.mjs` will auto-detect — no `api:` or `api_provider:` needed.
4. For big-tech endpoints or unusual setups, set `api_provider:` to one of: `greenhouse`, `ashby`, `lever`, `workday`, `smartrecruiters`, `eightfold`, `bamboohr`, `jobvite`, `microsoft-careers`, `amazon-jobs`, `apple-jobs`, `google-careers`, `meta-careers`.
5. Run `node scan.mjs --dry-run --company "<name>"` to verify.

## How to update verification status

Run a dry-run, observe the result, and update the table:

- ✅ verified — endpoint returns ≥1 expected job and the parser fills `title`, `url`, `location`.
- 🟡 best-effort — endpoint exists but coverage/format may vary by tenant.
- ⚠️ needs work — known issues; disable by default.

## Workday tenant URL shapes (cheat sheet)

```
https://{tenant}.{shard}.myworkdayjobs.com/{site}                             # human-facing
https://{tenant}.{shard}.myworkdayjobs.com/wday/cxs/{tenant}/{site}/jobs      # API auto-built
```

Common shards: `wd1`, `wd5`, `wd12`. Find the right one by visiting the company's career page and watching the URL.

Examples currently in `portals.yml`:
- NVIDIA: `nvidia.wd5.myworkdayjobs.com/NVIDIAExternalCareerSite`
- Salesforce: `salesforce.wd12.myworkdayjobs.com/External_Career_Site`
- Adobe: `adobe.wd5.myworkdayjobs.com/external_experienced`
- AT&T: `att.wd1.myworkdayjobs.com/ATTRecruit`
- Capital One: `capitalone.wd1.myworkdayjobs.com/Capital_One`
- Walmart: `walmart.wd5.myworkdayjobs.com/WalmartExternal`
- Tesla: `tesla.wd5.myworkdayjobs.com/External`
- Netflix: `netflix.wd1.myworkdayjobs.com/Netflix`
