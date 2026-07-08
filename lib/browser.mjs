/**
 * lib/browser.mjs — single entry point for browser-driven scraping.
 *
 * Tries (in order):
 *   1. Connect to a running Obscura CDP server if OBSCURA_WS is set.
 *   2. Use playwright-extra + stealth plugin (anti-fingerprinting).
 *   3. Fall back to plain Playwright (no stealth) if the plugin fails.
 *
 * Returns a uniform handle:
 *   {
 *     browser,        // playwright Browser
 *     context,        // pre-created BrowserContext (with reasonable headers)
 *     isObscura,      // true if connected to an Obscura CDP server
 *     close()         // close everything
 *   }
 *
 * Usage (from check-liveness.mjs, extract_jd.mjs, extract-blocked.mjs):
 *
 *   import { getBrowser } from './lib/browser.mjs';
 *   const { context, close } = await getBrowser({ stealth: true });
 *   const page = await context.newPage();
 *   await page.goto(url);
 *   ...
 *   await close();
 */

import './env.mjs';
import { chromium as plainChromium } from 'playwright';

let stealthChromium = null;

async function getStealthChromium() {
  if (stealthChromium) return stealthChromium;
  try {
    const { chromium } = await import('playwright-extra');
    const StealthPluginModule = await import('puppeteer-extra-plugin-stealth');
    const StealthPlugin = StealthPluginModule.default || StealthPluginModule;
    chromium.use(StealthPlugin());
    stealthChromium = chromium;
    return chromium;
  } catch (err) {
    console.warn(`[lib/browser] stealth plugin unavailable (${err.message}); falling back to plain Playwright`);
    stealthChromium = plainChromium;
    return plainChromium;
  }
}

const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const DEFAULT_VIEWPORT = { width: 1366, height: 800 };

export async function getBrowser({ stealth = true, headless = true } = {}) {
  const obscuraWs = process.env.OBSCURA_WS;

  if (obscuraWs) {
    try {
      const browser = await plainChromium.connectOverCDP(obscuraWs);
      const ctxs = browser.contexts();
      const context = ctxs.length > 0
        ? ctxs[0]
        : await browser.newContext({
            userAgent: DEFAULT_USER_AGENT,
            viewport: DEFAULT_VIEWPORT,
            ignoreHTTPSErrors: true,
          });
      return {
        browser,
        context,
        isObscura: true,
        async close() {
          try { await browser.close(); } catch { /* connectOverCDP browsers may not allow close */ }
        },
      };
    } catch (err) {
      console.warn(`[lib/browser] OBSCURA_WS=${obscuraWs} unreachable (${err.message}); falling back to local browser`);
    }
  }

  const driver = stealth ? await getStealthChromium() : plainChromium;
  const browser = await driver.launch({ headless });
  const context = await browser.newContext({
    userAgent: DEFAULT_USER_AGENT,
    viewport: DEFAULT_VIEWPORT,
    ignoreHTTPSErrors: true,
  });
  return {
    browser,
    context,
    isObscura: false,
    async close() {
      try { await context.close(); } catch { /* */ }
      try { await browser.close(); } catch { /* */ }
    },
  };
}
