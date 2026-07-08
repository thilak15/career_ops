# Stealth Browser & Anti-Bot Fallback (Workstream 3)

Career-ops uses three browser layers, in escalating intensity:

| Layer | When | Tooling |
|---|---|---|
| **1. Plain Playwright** | Default. ATS pages without bot protection (Greenhouse, Ashby, Lever, simple Workday tenants). | `chromium.launch()` |
| **2. Stealth Playwright** | Cloudflare-protected pages, Glassdoor, Indeed, public LinkedIn `/jobs/view/`. | `playwright-extra` + `puppeteer-extra-plugin-stealth` |
| **3. Obscura (optional escalation)** | Last-resort sites that defeat stealth plugins. | Locally-running [Obscura](https://github.com/h4ckf0r0day/obscura) CDP server, connected via `OBSCURA_WS`. |

`lib/browser.mjs` picks the right layer automatically. Most users only need layer 1 + 2.

## Layer 1 + 2 — out of the box

```bash
node check-liveness.mjs --stealth https://example.com/jobs/123
node extract_jd.mjs --stealth https://example.com/jobs/123 --output jds/example.md
node extract-blocked.mjs https://acme.wd1.myworkdayjobs.com/External/job/JR12345
```

`extract-blocked.mjs` always uses stealth and has per-host CSS selectors for Workday, Glassdoor, Indeed, and (optionally) public LinkedIn `/jobs/view/`.

## Layer 3 — Obscura (optional, advanced)

Only set this up if layer 2 fails on a target site. Obscura is a Rust-based stealth browser that ships its own anti-fingerprinting profile.

### One-time install

1. Download a release from [github.com/h4ckf0r0day/obscura/releases](https://github.com/h4ckf0r0day/obscura/releases) (or build from source if your platform isn't released).
2. Drop the binary at `./bin/obscura` (or set `OBSCURA_BINARY=/abs/path` in `.env.local`).
3. The `bin/` directory is gitignored.

### Run

```bash
npm run obscura:start
# Outputs:
#   Started (pid 12345).
#   Set this in .env.local for career-ops to use it:
#     OBSCURA_WS=ws://127.0.0.1:9222

# Then add OBSCURA_WS to .env.local. From this point on, lib/browser.mjs
# transparently uses Obscura instead of local Chromium.

npm run obscura:status   # check it's still alive
npm run obscura:stop     # SIGTERM
```

When `OBSCURA_WS` is set:
- `lib/browser.mjs` calls `chromium.connectOverCDP(ws)` instead of launching its own browser.
- All scripts that use `lib/browser.mjs` (check-liveness.mjs, extract_jd.mjs, extract-blocked.mjs) inherit Obscura.

## LinkedIn — explicit opt-in only

Even with stealth + Obscura, LinkedIn scraping is risky:
- It violates LinkedIn's ToS.
- LinkedIn aggressively bans suspicious traffic, and bans cascade to your authenticated account if you're logged in elsewhere.
- The scrape returns less info than logged-in browsing.

If you still want it:

```env
# .env.local
LINKEDIN_OPT_IN=1
```

Constraints:
- Only public `/jobs/view/{numeric-id}` URLs are accepted. Any other LinkedIn path is rejected.
- Hard cap: **30 URLs/day**, with a **5-second throttle** between requests. State is tracked in `.career-ops-linkedin-state.json` (gitignored).
- The recommended alternative is **Gmail ingestion**: subscribe to LinkedIn Job Alerts with a **United States** filter, label them `career-ops` in Gmail, and let `scan-email.mjs` extract the URLs. Far safer and zero anti-bot warfare.

## Honest expectations

- Layer 1 + 2 covers ~95% of the sites the user will see.
- Obscura buys you a few percent more, but not all sites — Cloudflare and Datadome are constantly evolving.
- The aggregator path (`scan-aggregators.mjs`, `scan-community.mjs`, `scan-email.mjs`) is more robust, more legal, and zero anti-bot risk. **Always prefer aggregators over scraping.**

## Troubleshooting

**Stealth plugin import fails:** `node extract-blocked.mjs` prints `[lib/browser] stealth plugin unavailable` and falls back to plain Playwright. Re-install:
```bash
npm install playwright-extra puppeteer-extra-plugin-stealth
```

**Obscura not detected:** `npm run obscura:status` reports the pid. If stale, the file `.obscura.pid` is auto-cleaned. If the process is alive but career-ops can't connect, double-check `OBSCURA_WS` matches the printed `ws://...` URL.

**LinkedIn rate-limit hit:** wait until midnight local, or set `--force` on a different host. There's no override for LinkedIn — by design.

**Cert errors on Microsoft Careers / `gcsservices.careers.microsoft.com`:** Microsoft's careers CDN sometimes routes through `*.azureedge.net`, which doesn't have the careers hostname in its TLS cert SAN. This is a network-routing issue, not something stealth can fix. Skip and use other sources.

## What `lib/browser.mjs` does, in pseudo-code

```js
if (process.env.OBSCURA_WS) {
  return await chromium.connectOverCDP(OBSCURA_WS); // layer 3
}
if (stealth) {
  return await playwrightExtra.launch();            // layer 2
}
return await chromium.launch();                     // layer 1
```

That's it. No magic.
