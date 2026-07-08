# Aggregator Setup (Workstream 2)

Career-ops can pull job postings from third-party aggregators that legally index LinkedIn, Indeed, Glassdoor, and company sites. All sources here are **free tier** and **US-pinned**.

## Quick start (zero-key sources only — no setup needed)

These work out of the box, no API keys:

```bash
# Public, no-key sources (RemoteOK + WeWorkRemotely + HN + YC):
node scan-aggregators.mjs --dry-run --source remoteok
node scan-aggregators.mjs --dry-run --source weworkremotely
node scan-community.mjs --dry-run

# Enabled by default in portals.yml.
```

## Add API keys (`.env.local`)

```bash
cp .env.local.example .env.local
# Edit .env.local and fill in only the keys you want.
```

`.env.local` is gitignored. Career-ops loads it automatically.

---

## SerpAPI Google Jobs (free 100/month)

The most useful aggregator — exposes Google's Jobs tab, which already aggregates LinkedIn / Indeed / Glassdoor / company sites.

1. Sign up at [serpapi.com/users/sign_up](https://serpapi.com/users/sign_up). No credit card required for the free tier.
2. Copy your API key from the dashboard.
3. Paste into `.env.local`:
   ```
   SERPAPI_KEY=your_key_here
   ```
4. In `portals.yml` under `aggregators.serpapi`, set `enabled: true`. Optionally tune the queries — they're pre-filled for AI/ML/Data roles.
5. Test:
   ```bash
   node scan-aggregators.mjs --dry-run --source serpapi
   ```

US lock: pinned via `location=United States` and `gl=us` in the request. No knob to turn off.

---

## JSearch via RapidAPI (free 100/day)

Aggregates LinkedIn / Indeed / ZipRecruiter / Glassdoor postings via a clean JSON API.

1. Subscribe (free) at [rapidapi.com/letscrape-6bRBa3QguO5/api/jsearch](https://rapidapi.com/letscrape-6bRBa3QguO5/api/jsearch).
2. From the API page, copy your `X-RapidAPI-Key`.
3. Paste into `.env.local`:
   ```
   RAPIDAPI_KEY=your_key_here
   ```
4. In `portals.yml` under `aggregators.jsearch`, set `enabled: true`. Country is locked to `us`.
5. Test:
   ```bash
   node scan-aggregators.mjs --dry-run --source jsearch
   ```

---

## Adzuna (free, generous limits)

Strong US job board API (US endpoint used).

1. Register at [developer.adzuna.com](https://developer.adzuna.com).
2. Get `app_id` + `app_key` from the dashboard.
3. Paste into `.env.local`:
   ```
   ADZUNA_APP_ID=your_id
   ADZUNA_APP_KEY=your_key
   ```
4. In `portals.yml` under `aggregators.adzuna`, set `enabled: true`. Career-ops only ever calls the `/v1/api/jobs/us/` endpoint — no other countries.
5. Test:
   ```bash
   node scan-aggregators.mjs --dry-run --source adzuna
   ```

---

## Jooble (free key, no card — recommended)

Aggregates 1,000+ sources (LinkedIn / Indeed / company sites), so it surfaces big-tech roles (Apple, Google, AMD, Qualcomm, Cisco, IBM, Uber, etc.) that have **no public ATS API**.

1. Get a free key in ~1 minute at [jooble.org/api/about](https://jooble.org/api/about). No credit card.
2. Paste into `.env.local`:
   ```
   JOOBLE_API_KEY=your_guid_key_here
   ```
3. In `portals.yml` under `aggregators.jooble`, set `enabled: true`. Location is pinned to `United States`.
4. Test:
   ```bash
   node scan-aggregators.mjs --dry-run --source jooble
   ```

One API request is used per query in the list (6 by default).

---

## JobsPipe (free tier: 100 credits/month, 2 req/sec — best quality)

30+ ATS + job boards (Greenhouse, Lever, Ashby, Workday, Indeed, LinkedIn, Glassdoor, ZipRecruiter…) normalized into one schema and **deduped across sources**.

1. Sign up at [jobspipe.dev](https://jobspipe.dev) and copy your `jp_live_...` key. No credit card.
2. Paste into `.env.local`:
   ```
   JOBSPIPE_API_KEY=jp_live_your_key_here
   ```
3. In `portals.yml` under `aggregators.jobspipe`, set `enabled: true`. Tune `limit` (jobs per query) and `max_age_days` (recency).
4. Test:
   ```bash
   node scan-aggregators.mjs --dry-run --source jobspipe
   ```

**Credit budget:** the free tier is **100 credits/month** and **1 credit per query**, so keep the query list short (4 by default) and set a high `limit` to get more jobs per credit. 4 queries = 4 credits per scan (~25 scans/month). Requests are throttled to ≤2/sec automatically.

---

## RemoteOK + WeWorkRemotely (no key)

Already enabled by default. The `require_us_friendly` flag in `portals.yml` filters for postings that include `US`, `USA`, `Americas`, `Worldwide`, `Anywhere`, or a US timezone hint (PT/ET/CT/MT) in the title or location field.

Disable by setting `enabled: false` for either source.

---

## HN "Who's Hiring" + YC Work at a Startup (no key)

Already enabled by default in `scan-community.mjs`.

- HN: pulls the latest `Ask HN: Who is hiring?` thread via Algolia and filters comments containing US/USA/REMOTE-US/Americas/major US city names.
- YC: fetches `workatastartup.com/companies.json` and applies `location_filter` to drop non-US roles.

```bash
node scan-community.mjs --dry-run
```

---

## Gmail ingestion (LinkedIn workaround)

The most powerful "LinkedIn replacement" — subscribe to LinkedIn Job Alerts (and Indeed / Otta / AngelList alerts) with **US-only filters set inside each platform**, label them in Gmail, and let career-ops ingest the URLs.

### Step 1 — Set up Gmail filters

In Gmail, create a filter:
- From: `jobs-noreply@linkedin.com OR jobalerts-noreply@indeed.com OR contact@otta.com OR <other alert senders>`
- Apply label: `career-ops`
- Skip the Inbox: optional

Click **Create filter**.

### Step 2 — Set up Google OAuth credentials

1. Go to [Google Cloud Console → APIs & Services → Credentials](https://console.cloud.google.com/apis/credentials).
2. Create a project (any name).
3. Enable the **Gmail API** for the project ([direct link](https://console.cloud.google.com/apis/library/gmail.googleapis.com)).
4. Go to **Credentials → Create Credentials → OAuth client ID**.
5. Application type: **TVs and Limited Input devices** (this enables device flow — no callback URL needed).
6. After creation, copy the **Client ID** and **Client Secret** into `.env.local`:
   ```
   GMAIL_CLIENT_ID=...
   GMAIL_CLIENT_SECRET=...
   ```
7. Configure the OAuth consent screen:
   - User type: **External**
   - Scopes: add **gmail.modify**
   - Test users: add your own Gmail address (so you can use the app while it's in "Testing" mode — no app review needed).

### Step 3 — Authorize career-ops

```bash
node scan-email.mjs --auth
```

This prints a URL and a 9-character code. Open the URL on any browser, sign in to your Gmail, paste the code, and approve. Career-ops stores the refresh token in `~/.config/career-ops/gmail-token.json` (gitignored).

### Step 4 — Run

```bash
node scan-email.mjs --dry-run
# then drop --dry-run when you're happy with the output
```

Career-ops reads unread emails labeled `career-ops`, extracts known job-board URLs (LinkedIn `/jobs/view`, Indeed `/viewjob`, etc.), filters to US-friendly text, dedups against `data/scan-history.tsv`, and appends to `data/pipeline.json`. Emails are marked read after processing.

### US filter at the source (recommended)

Inside LinkedIn / Indeed / Otta:
- Save your job alert with a **United States** location filter.
- Career-ops also runs an `isUSFriendly()` check on the email body as defense-in-depth.

Disable Gmail ingestion entirely by setting `aggregators.gmail.enabled: false` in `portals.yml`.

---

## Daily flow

After everything is configured:

```bash
npm run scan          # ATS APIs (no keys needed)
npm run scan:agg      # Aggregators
npm run scan:community # HN + YC
npm run scan:email    # Gmail alerts
# or:
npm run scan:all      # all of the above
```

Then evaluate the pipeline:
```bash
# In Claude Code / Cursor:
/career-ops pipeline
```

---

## Cost summary (monthly, all free tier)

| Source | Cost | Limit |
|---|---|---|
| ATS APIs (Greenhouse, Ashby, Lever, Workday, …) | $0 | unlimited |
| Big-tech custom JSON (Amazon verified, Google/Apple/Meta/MS optional) | $0 | unlimited |
| SerpAPI Google Jobs | $0 | 250 searches/month |
| JSearch RapidAPI | $0 | 200 calls/month |
| Adzuna | $0 | 1,000 calls/month |
| Jooble | $0 | 500 requests/month |
| JobsPipe | $0 | 100 credits/month (2 req/sec) |
| RemoteOK / WWR / HN / YC | $0 | public |
| Gmail OAuth | $0 | unlimited (within Gmail's API quotas) |

**Total: $0/month.**
