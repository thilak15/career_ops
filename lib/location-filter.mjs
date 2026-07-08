/**
 * lib/location-filter.mjs — shared location filter logic.
 *
 * Reads `location_filter` from portals.yml and returns a predicate.
 * Behavior preserves existing scan.mjs filter (lines 267–287) but is
 * also reusable from scan-aggregators.mjs and scan-community.mjs.
 *
 * US-only configuration for this candidate is enforced in portals.yml.
 */

export function buildLocationFilter(locationFilterConfig = {}) {
  const enabled = locationFilterConfig.enabled === true;
  const blocked = (locationFilterConfig.blocked_locations || []).map((k) => String(k).toLowerCase());
  const allowed = (locationFilterConfig.allowed_locations || []).map((k) => String(k).toLowerCase());

  return function applyLocationFilter(job) {
    if (!enabled) return true;

    const titleLower = (job.title || '').toLowerCase();
    const locLower = (job.location || '').toLowerCase();

    const hasBlocked = blocked.some((k) => titleLower.includes(k) || locLower.includes(k));
    if (hasBlocked) return false;

    if (job.location && allowed.length > 0) {
      const hasAllowed = allowed.some((k) => titleLower.includes(k) || locLower.includes(k));
      if (!hasAllowed) return false;
    }

    return true;
  };
}

function escapeRegex(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function toBoundaryRegex(keyword) {
  const k = String(keyword || '').trim();
  if (!k) return null;
  // Use \b boundaries on both sides so "AI" doesn't match "maintenance"
  // and "Java " (with trailing space) doesn't match "JavaScript".
  // For keywords containing non-word edges (e.g. ".NET", "Java "), \b
  // may not behave well, so wrap with (^|\W) and (\W|$) lookaround.
  return new RegExp(`(^|[^a-z0-9])${escapeRegex(k)}([^a-z0-9]|$)`, 'i');
}

export function buildTitleFilter(titleFilter = {}) {
  const positive = (titleFilter.positive || [])
    .map(toBoundaryRegex)
    .filter(Boolean);
  const negative = (titleFilter.negative || [])
    .map(toBoundaryRegex)
    .filter(Boolean);

  return function applyTitleFilter(title) {
    const t = String(title || '');
    const hasPositive = positive.length === 0 || positive.some((rx) => rx.test(t));
    const hasNegative = negative.some((rx) => rx.test(t));
    return hasPositive && !hasNegative;
  };
}

const US_KEYWORDS = [
  'united states',
  ' usa',
  ' u.s.',
  ' u.s ',
  ' us ',
  '(us)',
  ' us-',
  ' us,',
  'us-only',
  'us only',
  'remote us',
  'remote, us',
  'remote (us)',
  'remote-us',
  'americas',
  'north america',
  'anywhere in us',
  'anywhere (us)',
  'worldwide',
  'anywhere',
  ' pt ',
  ' et ',
  ' ct ',
  ' mt ',
  'pacific time',
  'eastern time',
  'central time',
  'mountain time',
  'pst',
  'pdt',
  'est',
  'edt',
  'cst',
  'cdt',
  'mst',
  'mdt',
  ' ny',
  ' sf',
  'san francisco',
  'new york',
  'austin',
  'dallas',
  'seattle',
  'boston',
  'chicago',
  'los angeles',
  'denver',
  'atlanta',
  'miami',
  'houston',
  'plano',
  'raleigh',
  'charlotte',
  'palo alto',
  'mountain view',
  'menlo park',
  'san jose',
  'pittsburgh',
  'san diego',
  'portland',
  'minneapolis',
  'phoenix',
];

export function isUSFriendly(text = '') {
  const t = ` ${String(text).toLowerCase()} `;
  return US_KEYWORDS.some((k) => t.includes(k));
}
