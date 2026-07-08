/**
 * lib/env.mjs — minimal .env.local loader.
 *
 * Loads KEY=value pairs from .env.local (gitignored) into process.env on
 * import. No external deps. Existing process.env values win.
 */

import { readFileSync, existsSync } from 'fs';

let loaded = false;

export function loadEnv(path = '.env.local') {
  if (loaded) return;
  loaded = true;

  if (!existsSync(path)) return;

  const text = readFileSync(path, 'utf-8');
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 0) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"'))
      || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

loadEnv();
