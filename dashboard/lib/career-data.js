import fs from 'fs';
import path from 'path';

// The dashboard lives in {career-ops}/dashboard, data lives one level up.
export const ROOT = path.resolve(process.cwd(), '..');

const PIPELINE_JSON = path.join(ROOT, 'data', 'pipeline.json');
const APPLICATIONS_MD = path.join(ROOT, 'data', 'applications.md');
const SCAN_HISTORY_TSV = path.join(ROOT, 'data', 'scan-history.tsv');
const REPORTS_DIR = path.join(ROOT, 'reports');
const ADDITIONS_DIR = path.join(ROOT, 'batch', 'tracker-additions');
const BACKUPS_DIR = path.join(ROOT, 'data', 'backups');
const BULK_PROGRESS_JSON = path.join(ROOT, 'data', 'bulk-progress.json');
const BULK_CONTROL_JSON = path.join(ROOT, 'data', 'bulk-control.json');

export const CANONICAL_STATUSES = [
  'Evaluated',
  'Applied',
  'Responded',
  'Interview',
  'Offer',
  'Rejected',
  'Discarded',
  'SKIP',
];

// ── Pipeline (data/pipeline.json) ────────────────────────────────

export function readPipeline() {
  if (!fs.existsSync(PIPELINE_JSON)) return [];
  try {
    return JSON.parse(fs.readFileSync(PIPELINE_JSON, 'utf-8'));
  } catch {
    return [];
  }
}

export function writePipeline(jobs) {
  fs.writeFileSync(PIPELINE_JSON, JSON.stringify(jobs, null, 2));
}

export function removePipelineJob(id) {
  const jobs = readPipeline();
  const next = jobs.filter((j) => j.id !== id);
  writePipeline(next);
  return jobs.length - next.length;
}

// Mark a pipeline job as applied: write a tracker-addition TSV and drop it
// from the pipeline (merge-tracker.mjs assigns the real number).
export function markPipelineJobApplied(job) {
  const date = new Date().toISOString().slice(0, 10);
  const slug = (job.company || 'company').toLowerCase().replace(/\W+/g, '-');
  const score = job.score && job.score !== 'null' ? job.score : 'N/A';
  const tsv = [
    '999',
    date,
    job.company || 'Unknown',
    job.title || job.role || 'Unknown role',
    'Applied',
    score,
    '❌',
    '',
    'Applied via dashboard',
  ].join('\t');
  fs.mkdirSync(ADDITIONS_DIR, { recursive: true });
  fs.writeFileSync(path.join(ADDITIONS_DIR, `web-${Date.now()}-${slug}.tsv`), tsv);
  removePipelineJob(job.id);
}

// ── Maintenance (clear / reset) ──────────────────────────────────

// Every destructive action snapshots the file to data/backups/ first.
function backupFile(file) {
  if (!fs.existsSync(file)) return;
  fs.mkdirSync(BACKUPS_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  fs.copyFileSync(file, path.join(BACKUPS_DIR, `${stamp}-${path.basename(file)}`));
}

const TRACKER_HEADER = [
  '# Applications Tracker',
  '',
  '| # | Date | Company | Role | Score | Status | PDF | Report | Notes |',
  '|---|------|---------|------|-------|--------|-----|--------|-------|',
  '',
].join('\n');

const SCAN_HISTORY_HEADER = 'url\tfirst_seen\tportal\ttitle\tcompany\tstatus\n';

export function clearPipelineJobs(scope) {
  backupFile(PIPELINE_JSON);
  if (scope === 'all') {
    writePipeline([]);
    return;
  }
  writePipeline(readPipeline().filter((j) => j.status !== scope));
}

export function clearScanHistory() {
  backupFile(SCAN_HISTORY_TSV);
  fs.writeFileSync(SCAN_HISTORY_TSV, SCAN_HISTORY_HEADER);
}

export function clearTracker() {
  backupFile(APPLICATIONS_MD);
  fs.writeFileSync(APPLICATIONS_MD, TRACKER_HEADER);
}

export function resetEverything() {
  clearPipelineJobs('all');
  clearScanHistory();
  clearTracker();
  clearReports();
}

export function clearReports() {
  if (!fs.existsSync(REPORTS_DIR)) return;
  fs.mkdirSync(BACKUPS_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupDir = path.join(BACKUPS_DIR, `${stamp}-reports`);
  fs.mkdirSync(backupDir, { recursive: true });
  for (const f of fs.readdirSync(REPORTS_DIR)) {
    if (!f.endsWith('.md')) continue;
    fs.copyFileSync(path.join(REPORTS_DIR, f), path.join(backupDir, f));
    fs.unlinkSync(path.join(REPORTS_DIR, f));
  }
}

// ── Bulk evaluation progress + control ───────────────────────────

export function readBulkProgress() {
  if (!fs.existsSync(BULK_PROGRESS_JSON)) return null;
  try {
    return JSON.parse(fs.readFileSync(BULK_PROGRESS_JSON, 'utf-8'));
  } catch {
    return null;
  }
}

function readBulkControl() {
  if (!fs.existsSync(BULK_CONTROL_JSON)) return { stop: false, skipIds: [] };
  try {
    const c = JSON.parse(fs.readFileSync(BULK_CONTROL_JSON, 'utf-8'));
    return { stop: !!c.stop, skipIds: Array.isArray(c.skipIds) ? c.skipIds : [] };
  } catch {
    return { stop: false, skipIds: [] };
  }
}

export function requestBulkStop() {
  const c = readBulkControl();
  c.stop = true;
  fs.writeFileSync(BULK_CONTROL_JSON, JSON.stringify(c, null, 2));
}

export function requestBulkSkip(id) {
  const c = readBulkControl();
  if (!c.skipIds.includes(id)) c.skipIds.push(id);
  fs.writeFileSync(BULK_CONTROL_JSON, JSON.stringify(c, null, 2));
}

// ── Tracker (data/applications.md) ───────────────────────────────

export function readTracker() {
  if (!fs.existsSync(APPLICATIONS_MD)) return [];
  const lines = fs.readFileSync(APPLICATIONS_MD, 'utf-8').split('\n');
  const apps = [];
  for (const line of lines) {
    if (!line.startsWith('|') || line.includes('---')) continue;
    const cols = line.split('|').map((c) => c.trim());
    if (cols.length < 10) continue;
    if (cols[1] === '#' || cols[1] === '') continue;
    const reportMatch = (cols[8] || '').match(/\((reports\/[^)]+)\)/);
    apps.push({
      id: cols[1],
      date: cols[2],
      company: cols[3].replace(/\[|\]|\(http[^)]+\)/g, '').trim(),
      role: cols[4].replace(/\[|\]|\(http[^)]+\)/g, '').trim(),
      score: cols[5].replace(/\*\*/g, ''),
      status: cols[6].replace(/\*\*/g, ''),
      pdf: cols[7],
      report: reportMatch ? path.basename(reportMatch[1]) : null,
      notes: cols[9],
    });
  }
  return apps;
}

export function updateTrackerStatus(id, status) {
  if (!CANONICAL_STATUSES.includes(status)) {
    throw new Error(`Non-canonical status: ${status}`);
  }
  const content = fs.readFileSync(APPLICATIONS_MD, 'utf-8');
  const lines = content.split('\n');
  let updated = false;
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].startsWith('|')) continue;
    const cols = lines[i].split('|');
    if (cols.length < 10) continue;
    if (cols[1].trim() === String(id)) {
      cols[6] = ` ${status} `;
      lines[i] = cols.join('|');
      updated = true;
      break;
    }
  }
  if (updated) fs.writeFileSync(APPLICATIONS_MD, lines.join('\n'));
  return updated;
}

// ── Reports (reports/*.md) ───────────────────────────────────────

function parseReportHeader(content) {
  const meta = { company: '', role: '', date: '', score: '', displayTitle: '' };
  const head = content.slice(0, 2500);

  const companyLine = head.match(/^\*\*Company:\*\*\s*(.+)$/im);
  if (companyLine) meta.company = companyLine[1].trim();

  const roleLine = head.match(/^\*\*Role:\*\*\s*(.+)$/im);
  if (roleLine) meta.role = roleLine[1].trim();

  const dateLine = head.match(/^\*\*Date:\*\*\s*(\d{4}-\d{2}-\d{2})/im);
  if (dateLine) meta.date = dateLine[1];

  const scoreLine = head.match(/^\*\*Score:\*\*\s*(.+)$/im);
  if (scoreLine) meta.score = scoreLine[1].trim();

  const h1 = head.match(/^#\s+(.+)$/m);
  if (h1) {
    const t = h1[1]
      .replace(/^(Evaluation Report|Evaluation|Job Evaluation):\s*/i, '')
      .trim();
    meta.displayTitle = t;
    if (!meta.role || !meta.company) {
      const atMatch = t.match(/^(.+?)\s+at\s+(.+)$/i);
      const dashMatch = t.match(/^(.+?)\s*--\s*(.+)$/);
      if (atMatch) {
        if (!meta.role) meta.role = atMatch[1].trim();
        if (!meta.company) meta.company = atMatch[2].trim();
      } else if (dashMatch) {
        if (!meta.company) meta.company = dashMatch[1].trim();
        if (!meta.role) meta.role = dashMatch[2].trim();
      } else if (!meta.role) {
        meta.role = t;
      }
    }
  }

  return meta;
}

function dateFromFilename(filename) {
  const m = filename.match(/(\d{4}-\d{2}-\d{2})\.md$/);
  return m ? m[1] : '';
}

function labelFromFilename(filename) {
  const base = filename.replace(/\.md$/, '');
  const withoutDate = base.replace(/-\d{4}-\d{2}-\d{2}$/, '');
  const slug = withoutDate.replace(/^\d{3}-/, '');
  if (!slug) return base;
  return slug
    .split('-')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

export function listReports() {
  if (!fs.existsSync(REPORTS_DIR)) return [];
  const trackerByReport = new Map(
    readTracker()
      .filter((t) => t.report)
      .map((t) => [t.report, t]),
  );

  return fs
    .readdirSync(REPORTS_DIR)
    .filter((f) => f.endsWith('.md'))
    .map((f) => {
      const full = path.join(REPORTS_DIR, f);
      const stat = fs.statSync(full);
      const content = fs.readFileSync(full, 'utf-8');
      const header = parseReportHeader(content);
      const tracked = trackerByReport.get(f);
      const company = tracked?.company || header.company || labelFromFilename(f).split(' ')[0] || '';
      const role = tracked?.role || header.role || header.displayTitle || labelFromFilename(f);
      const date =
        tracked?.date ||
        header.date ||
        dateFromFilename(f) ||
        stat.mtime.toISOString().slice(0, 10);
      const score = tracked?.score || header.score || '';

      return {
        name: f,
        modified: stat.mtime.toISOString(),
        company,
        role,
        date,
        score,
        label: company && role ? `${company} — ${role}` : role || f,
      };
    })
    .sort((a, b) => (b.date || '').localeCompare(a.date || '') || b.name.localeCompare(a.name));
}

export function readReport(name) {
  // Prevent path traversal: only allow bare .md filenames inside reports/.
  const base = path.basename(name);
  if (!base.endsWith('.md')) return null;
  const full = path.join(REPORTS_DIR, base);
  if (!fs.existsSync(full)) return null;
  return fs.readFileSync(full, 'utf-8');
}

// ── Analytics ────────────────────────────────────────────────────

function normalizeStatus(raw) {
  const s = (raw || '').replace(/\*\*/g, '').trim().toLowerCase();
  const map = {
    evaluated: 'Evaluated',
    pending: 'Evaluated',
    hold: 'Evaluated',
    applied: 'Applied',
    sent: 'Applied',
    submitted: 'Applied',
    responded: 'Responded',
    interview: 'Interview',
    interviewing: 'Interview',
    offer: 'Offer',
    rejected: 'Rejected',
    discarded: 'Discarded',
    closed: 'Discarded',
    withdrawn: 'Discarded',
    skip: 'SKIP',
    monitor: 'SKIP',
  };
  return map[s] || null;
}

function parseScore(raw) {
  const m = (raw || '').match(/(\d+(?:\.\d+)?)\s*\/\s*5/);
  return m ? parseFloat(m[1]) : null;
}

export function computeAnalytics() {
  const apps = readTracker();
  const statusCounts = {};
  for (const s of CANONICAL_STATUSES) statusCounts[s] = 0;
  let unknown = 0;

  const scores = [];
  for (const app of apps) {
    const st = normalizeStatus(app.status);
    if (st) statusCounts[st]++;
    else unknown++;
    const sc = parseScore(app.score);
    if (sc !== null) scores.push(sc);
  }

  // Funnel: a stage counts everything at that stage or beyond.
  const beyond = (stages) =>
    stages.reduce((sum, s) => sum + statusCounts[s], 0);
  const funnel = [
    { stage: 'Evaluated', count: apps.length - unknown },
    { stage: 'Applied', count: beyond(['Applied', 'Responded', 'Interview', 'Offer', 'Rejected']) },
    { stage: 'Responded', count: beyond(['Responded', 'Interview', 'Offer']) },
    { stage: 'Interview', count: beyond(['Interview', 'Offer']) },
    { stage: 'Offer', count: beyond(['Offer']) },
  ];

  const buckets = [
    { label: '4.5 – 5.0', min: 4.5, max: 5.01, count: 0 },
    { label: '4.0 – 4.4', min: 4.0, max: 4.5, count: 0 },
    { label: '3.5 – 3.9', min: 3.5, max: 4.0, count: 0 },
    { label: '3.0 – 3.4', min: 3.0, max: 3.5, count: 0 },
    { label: '< 3.0', min: 0, max: 3.0, count: 0 },
  ];
  for (const s of scores) {
    const b = buckets.find((b) => s >= b.min && s < b.max);
    if (b) b.count++;
  }

  const applied = funnel[1].count;
  const conversion = {
    response: applied ? Math.round((funnel[2].count / applied) * 100) : 0,
    interview: applied ? Math.round((funnel[3].count / applied) * 100) : 0,
    offer: applied ? Math.round((funnel[4].count / applied) * 100) : 0,
  };

  // Weekly activity, last 8 ISO weeks.
  const weeks = new Map();
  const now = new Date();
  for (let i = 7; i >= 0; i--) {
    const d = new Date(now);
    d.setDate(d.getDate() - i * 7);
    weeks.set(isoWeekKey(d), 0);
  }
  for (const app of apps) {
    const d = new Date(app.date);
    if (isNaN(d)) continue;
    const key = isoWeekKey(d);
    if (weeks.has(key)) weeks.set(key, weeks.get(key) + 1);
  }

  const pipeline = readPipeline();

  return {
    totals: {
      tracked: apps.length,
      reports: listReports().length,
      pendingInbox: pipeline.filter((j) => j.status === 'pending').length,
      avgScore: scores.length
        ? (scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(2)
        : null,
      topScore: scores.length ? Math.max(...scores).toFixed(1) : null,
    },
    statusCounts,
    funnel,
    scoreDistribution: buckets.map(({ label, count }) => ({ label, count })),
    conversion,
    weeklyActivity: [...weeks.entries()].map(([week, count]) => ({ week, count })),
  };
}

function isoWeekKey(date) {
  const d = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}
