'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

const AGE_FILTERS = [
  { id: 'all', label: 'Any date' },
  { id: '1', label: 'Last 24 hours' },
  { id: '2', label: 'Last 2 days' },
  { id: '5', label: 'Last 5 days' },
  { id: '7', label: 'Last week' },
  { id: '30', label: 'Last 30 days' },
];

const SCAN_WINDOWS = [
  { id: 'all', label: 'Scan: all jobs' },
  { id: '1', label: 'Scan: last 24 hours' },
  { id: '2', label: 'Scan: last 2 days' },
  { id: '5', label: 'Scan: last 5 days' },
  { id: '7', label: 'Scan: last week' },
  { id: '14', label: 'Scan: last 2 weeks' },
  { id: '30', label: 'Scan: last 30 days' },
];

const SCORE_FILTERS = [
  { id: 'all', label: 'Any score' },
  { id: '4', label: 'Score 4+' },
  { id: '3', label: 'Score 3+' },
  { id: '2', label: 'Score 2+' },
  { id: 'unscored', label: 'Unscored' },
];

const RESET_ACTIONS = [
  { id: 'clear-pending', label: 'Clear pending inbox', confirm: 'Remove all pending jobs from the inbox?' },
  { id: 'clear-evaluated', label: 'Clear evaluated jobs', confirm: 'Remove all evaluated jobs from the pipeline?' },
  { id: 'clear-pipeline', label: 'Clear entire job list', confirm: 'Remove ALL jobs (pending and evaluated) from the pipeline?' },
  { id: 'clear-history', label: 'Clear scan history', confirm: 'Clear scan history? Future scans will re-discover jobs that were previously seen.' },
  { id: 'clear-tracker', label: 'Clear application tracker', confirm: 'Delete ALL entries in the application tracker? A backup is saved to data/backups/.' },
  { id: 'clear-reports', label: 'Clear evaluation reports', confirm: 'Delete ALL evaluation reports? Files are backed up to data/backups/ before removal.' },
  { id: 'reset-all', label: 'Reset everything', confirm: 'Reset everything: job list, scan history, tracker, and reports? Backups are saved to data/backups/.' },
];

// Map a raw job source (as stored in pipeline.json) to a friendly label
// for the source filter. Direct-ATS providers collapse into one group.
const SOURCE_LABELS = {
  jooble: 'Jooble',
  jobspipe: 'JobsPipe',
  'serpapi-company': 'Company site (Google)',
  'serpapi-board': 'Google Jobs (board)',
  'serpapi-google-jobs': 'Google Jobs',
  jsearch: 'JSearch',
  'adzuna-us': 'Adzuna',
  remoteok: 'RemoteOK',
  weworkremotely: 'WeWorkRemotely',
  hackernews: 'HN Who\u2019s Hiring',
  yc: 'YC',
  email: 'Email alerts',
};

function sourceLabel(raw) {
  const s = (raw || 'ats').trim();
  if (SOURCE_LABELS[s]) return SOURCE_LABELS[s];
  if (s === 'ats' || s.endsWith('-api')) return 'Company site (ATS)';
  return s;
}

// Split a raw location string ("Boston, MA; New York, NY | Remote") into
// individual locations. Workday's "N Locations" placeholder gets its own bucket.
function splitLocations(raw) {
  const s = (raw || '').trim();
  if (!s) return [];
  if (/^\d+\s+Locations$/i.test(s)) return ['Multiple (unspecified)'];
  return s
    .split(/[;|]/)
    .map((p) => p.trim())
    .filter(Boolean);
}

function daysAgo(dateStr) {
  if (!dateStr) return null;
  const t = Date.parse(dateStr);
  if (Number.isNaN(t)) return null;
  return Math.floor((Date.now() - t) / 86_400_000);
}

function postedLabel(dateStr) {
  const d = daysAgo(dateStr);
  if (d === null) return 'date unknown';
  if (d <= 0) return 'posted today';
  if (d === 1) return 'posted yesterday';
  return `posted ${d} days ago`;
}

export default function PipelinePage() {
  const [data, setData] = useState({ pending: [], evaluated: [] });
  const [tab, setTab] = useState('pending');
  const [company, setCompany] = useState('all');
  const [role, setRole] = useState('');
  const [location, setLocation] = useState('all');
  const [sourceFilter, setSourceFilter] = useState('all');
  const [scoreFilter, setScoreFilter] = useState('all');
  const [sortBy, setSortBy] = useState('date');
  const [age, setAge] = useState('all');
  const [order, setOrder] = useState('desc');
  const [scanWindow, setScanWindow] = useState('all');
  const [running, setRunning] = useState(null);
  const [resetOpen, setResetOpen] = useState(false);
  const [evalOpen, setEvalOpen] = useState(false);
  const [progress, setProgress] = useState(null);
  const [bulkRunning, setBulkRunning] = useState(false);
  const resetRef = useRef(null);
  const evalRef = useRef(null);

  const load = useCallback(async () => {
    const res = await fetch('/api/pipeline');
    setData(await res.json());
    const run = await fetch('/api/run');
    setRunning((await run.json()).running);
  }, []);

  const loadProgress = useCallback(async () => {
    const res = await fetch('/api/bulk-progress');
    const json = await res.json();
    setBulkRunning(json.running);
    setProgress(json.progress);
  }, []);

  useEffect(() => {
    load();
    loadProgress();
  }, [load, loadProgress]);

  // Poll while a script is running so counts refresh when it finishes.
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => {
      load();
      loadProgress();
    }, 2000);
    return () => clearInterval(t);
  }, [running, load, loadProgress]);

  useEffect(() => {
    if (!resetOpen && !evalOpen) return;
    const close = (e) => {
      if (resetRef.current && !resetRef.current.contains(e.target)) setResetOpen(false);
      if (evalRef.current && !evalRef.current.contains(e.target)) setEvalOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [resetOpen, evalOpen]);

  const act = async (action, id) => {
    await fetch('/api/pipeline', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, id }),
    });
    load();
  };

  const run = async (script) => {
    const body = { script };
    if (script === 'scan' && scanWindow !== 'all') body.maxAge = Number(scanWindow);
    const res = await fetch('/api/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const { error } = await res.json();
      alert(error);
    }
    load();
    loadProgress();
  };

  // Evaluate a subset. scope: 'all' | 'filtered' | 'company' | 'age' | 'score4' | 'score3'
  const runEvaluate = async (scope) => {
    setEvalOpen(false);
    const body = { script: 'bulk-evaluate' };
    let count = data.pending.length;

    if (scope === 'filtered') {
      const ids = filtered.filter((j) => j.status === 'pending').map((j) => j.id);
      if (ids.length === 0) {
        alert('No pending jobs match the current filters.');
        return;
      }
      body.ids = ids;
      count = ids.length;
    } else if (scope === 'company' && company !== 'all') {
      body.company = company;
      count = filtered.length;
    } else if (scope === 'age' && age !== 'all') {
      body.maxAge = Number(age);
      count = filtered.length;
    } else if (scope === 'score4' || scope === 'score3') {
      const min = scope === 'score4' ? 4 : 3;
      const matching = data.pending.filter((j) => (j.pre_score ?? 0) >= min);
      if (matching.length === 0) {
        alert(`No pending jobs have a triage score of ${min}+. Run "Quick score" first.`);
        return;
      }
      body.minScore = min;
      count = matching.length;
    }

    if (!window.confirm(`Evaluate ${count} job(s)? This runs the AI evaluator one job at a time.`)) {
      return;
    }

    const res = await fetch('/api/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const { error } = await res.json();
      alert(error);
      return;
    }
    load();
    loadProgress();
  };

  const stopBulk = async () => {
    await fetch('/api/bulk-progress', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'stop' }),
    });
    loadProgress();
  };

  const skipBulk = async (id) => {
    await fetch('/api/bulk-progress', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'skip', id }),
    });
    loadProgress();
  };

  const maintenance = async (action, confirmText) => {
    setResetOpen(false);
    if (!window.confirm(confirmText)) return;
    const res = await fetch('/api/maintenance', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action }),
    });
    if (!res.ok) {
      const { error } = await res.json();
      alert(error);
    }
    load();
  };

  const jobs = tab === 'pending' ? data.pending : data.evaluated;

  // The source dropdown itself always lists every source present, so the
  // user can switch between them. Its counts are independent of other filters.
  const sources = useMemo(() => {
    const counts = new Map();
    for (const j of jobs) {
      const label = sourceLabel(j.source);
      counts.set(label, (counts.get(label) || 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [jobs]);

  // Company / role / location options are scoped to the selected source, so
  // picking "Jooble" narrows the company list to companies Jooble returned.
  const sourceScopedJobs = useMemo(
    () => (sourceFilter === 'all' ? jobs : jobs.filter((j) => sourceLabel(j.source) === sourceFilter)),
    [jobs, sourceFilter],
  );

  const companies = useMemo(() => {
    const set = new Set(sourceScopedJobs.map((j) => (j.company || '').trim()).filter(Boolean));
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [sourceScopedJobs]);

  const roles = useMemo(() => {
    const set = new Set(sourceScopedJobs.map((j) => (j.title || j.role || '').trim()).filter(Boolean));
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [sourceScopedJobs]);

  // Normalized single locations with job counts (multi-location postings
  // are split, so "Boston, MA" lists every job available in Boston).
  const locations = useMemo(() => {
    const counts = new Map();
    for (const j of sourceScopedJobs) {
      for (const part of new Set(splitLocations(j.location))) {
        counts.set(part, (counts.get(part) || 0) + 1);
      }
    }
    return [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [sourceScopedJobs]);

  // When the source changes, drop a company/location selection that no longer
  // exists within that source so the view doesn't go unexpectedly empty.
  useEffect(() => {
    if (company !== 'all' && !companies.includes(company)) setCompany('all');
    if (location !== 'all' && !locations.some(([l]) => l === location)) setLocation('all');
  }, [companies, locations, company, location]);

  const filtered = useMemo(() => {
    let list = jobs;
    if (company !== 'all') {
      list = list.filter((j) => (j.company || '').trim() === company);
    }
    if (sourceFilter !== 'all') {
      list = list.filter((j) => sourceLabel(j.source) === sourceFilter);
    }
    if (role) {
      const q = role.toLowerCase();
      list = list.filter((j) => (j.title || j.role || '').toLowerCase().includes(q));
    }
    if (location !== 'all') {
      list = list.filter((j) => splitLocations(j.location).includes(location));
    }
    if (scoreFilter !== 'all') {
      if (scoreFilter === 'unscored') {
        list = list.filter((j) => j.pre_score == null);
      } else {
        const min = Number(scoreFilter);
        list = list.filter((j) => (j.pre_score ?? 0) >= min);
      }
    }
    if (age !== 'all') {
      const maxDays = Number(age);
      list = list.filter((j) => {
        const d = daysAgo(j.posted_date);
        return d !== null && d < maxDays;
      });
    }
    const dir = order === 'asc' ? 1 : -1;
    if (sortBy === 'score') {
      return [...list].sort((a, b) => {
        const sa = a.pre_score ?? -1;
        const sb = b.pre_score ?? -1;
        if (sa !== sb) return sa < sb ? -dir : dir; // desc = highest first
        return (b.posted_date || '').localeCompare(a.posted_date || '');
      });
    }
    return [...list].sort((a, b) => {
      const da = a.posted_date || '';
      const db = b.posted_date || '';
      if (da && db && da !== db) return da < db ? -dir : dir;
      if (da && !db) return -1; // undated jobs always sink to the bottom
      if (!da && db) return 1;
      return (b.fetched_date || '').localeCompare(a.fetched_date || '');
    });
  }, [jobs, company, role, location, sourceFilter, scoreFilter, age, order, sortBy]);

  const selectClass =
    'rounded-lg border border-[#232838] bg-[#11141d] px-3 py-1.5 text-sm text-[#cdd6f4] focus:outline-none focus:border-[#3b4670]';

  return (
    <div>
      <div className="flex items-start justify-between mb-6 flex-wrap gap-3">
        <div>
          <h2 className="text-xl font-semibold text-[#e2e8f4] tracking-tight">Pipeline</h2>
          <p className="text-sm text-[#6b7391] mt-1">
            {data.pending.length} pending, {data.evaluated.length} evaluated
          </p>
        </div>
        <div className="flex gap-2 items-center flex-wrap">
          <select value={scanWindow} onChange={(e) => setScanWindow(e.target.value)} className={selectClass}>
            {SCAN_WINDOWS.map((w) => (
              <option key={w.id} value={w.id}>{w.label}</option>
            ))}
          </select>
          <ActionButton onClick={() => run('scan')} disabled={!!running}>
            {running === 'scan' ? 'Scanning...' : 'Run scan'}
          </ActionButton>

          <ActionButton
            onClick={() => run('scan-aggregators')}
            disabled={!!running}
            title="Scan aggregators (Jooble, JobsPipe, Adzuna, etc.) for big-tech and cross-board roles. Requires API keys in .env.local."
          >
            {running === 'scan-aggregators' ? 'Scanning...' : 'Scan aggregators'}
          </ActionButton>

          <ActionButton
            onClick={() => {
              const unscored = data.pending.filter((j) => j.pre_score == null).length;
              if (unscored === 0) {
                alert('All pending jobs already have a triage score.');
                return;
              }
              if (window.confirm(`Quick-score ${unscored} unscored job(s)? Uses one cheap Gemini Flash call per ~25 jobs (no full evaluation).`)) {
                run('triage');
              }
            }}
            disabled={!!running}
            title="Cheap triage: batch-scores pending jobs 1-5 by title/company fit, without fetching JDs"
          >
            {running === 'triage' ? 'Scoring...' : 'Quick score'}
          </ActionButton>

          {running && (
            <ActionButton
              danger
              onClick={async () => {
                await fetch('/api/run', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ action: 'stop' }),
                });
                load();
                loadProgress();
              }}
              title={`Stop the running ${running} process`}
            >
              Stop {running === 'triage' ? 'scoring' : running === 'bulk-evaluate' ? 'evaluating' : running.startsWith('scan') ? 'scan' : running}
            </ActionButton>
          )}

          <div className="relative" ref={evalRef}>
            <ActionButton onClick={() => setEvalOpen((o) => !o)} disabled={!!running}>
              {running === 'bulk-evaluate' ? 'Evaluating...' : 'Evaluate'}
            </ActionButton>
            {evalOpen && (
              <div className="absolute right-0 top-full mt-2 z-40 w-72 rounded-xl border border-[#232838] bg-[#11141d] shadow-2xl overflow-hidden">
                <button
                  onClick={() => runEvaluate('filtered')}
                  className="block w-full text-left px-4 py-2.5 text-sm text-[#cdd6f4] hover:bg-[#1a1f2e]"
                >
                  Evaluate current view
                  <span className="block text-xs text-[#6b7391]">
                    {filtered.filter((j) => j.status === 'pending').length} job(s) matching filters
                  </span>
                </button>
                <button
                  onClick={() => runEvaluate('company')}
                  disabled={company === 'all'}
                  className="block w-full text-left px-4 py-2.5 text-sm text-[#cdd6f4] hover:bg-[#1a1f2e] disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  Evaluate by company
                  <span className="block text-xs text-[#6b7391]">
                    {company === 'all' ? 'Pick a company first' : company}
                  </span>
                </button>
                <button
                  onClick={() => runEvaluate('age')}
                  disabled={age === 'all'}
                  className="block w-full text-left px-4 py-2.5 text-sm text-[#cdd6f4] hover:bg-[#1a1f2e] disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  Evaluate by date posted
                  <span className="block text-xs text-[#6b7391]">
                    {age === 'all' ? 'Pick a date filter first' : AGE_FILTERS.find((f) => f.id === age)?.label}
                  </span>
                </button>
                <button
                  onClick={() => runEvaluate('score4')}
                  className="block w-full text-left px-4 py-2.5 text-sm text-[#cdd6f4] hover:bg-[#1a1f2e] border-t border-[#232838]"
                >
                  Evaluate triage score 4+
                  <span className="block text-xs text-[#6b7391]">
                    {data.pending.filter((j) => (j.pre_score ?? 0) >= 4).length} job(s) — run Quick score first
                  </span>
                </button>
                <button
                  onClick={() => runEvaluate('score3')}
                  className="block w-full text-left px-4 py-2.5 text-sm text-[#cdd6f4] hover:bg-[#1a1f2e]"
                >
                  Evaluate triage score 3+
                  <span className="block text-xs text-[#6b7391]">
                    {data.pending.filter((j) => (j.pre_score ?? 0) >= 3).length} job(s)
                  </span>
                </button>
                <button
                  onClick={() => runEvaluate('all')}
                  className="block w-full text-left px-4 py-2.5 text-sm text-[#cdd6f4] hover:bg-[#1a1f2e] border-t border-[#232838]"
                >
                  Evaluate all pending
                  <span className="block text-xs text-[#6b7391]">{data.pending.length} job(s)</span>
                </button>
              </div>
            )}
          </div>

          <ActionButton onClick={() => run('merge')} disabled={!!running}>
            Merge tracker
          </ActionButton>
          <div className="relative" ref={resetRef}>
            <ActionButton danger onClick={() => setResetOpen((o) => !o)}>
              Reset
            </ActionButton>
            {resetOpen && (
              <div className="absolute right-0 top-full mt-2 z-40 w-64 rounded-xl border border-[#232838] bg-[#11141d] shadow-2xl overflow-hidden">
                {RESET_ACTIONS.map((a, i) => (
                  <button
                    key={a.id}
                    onClick={() => maintenance(a.id, a.confirm)}
                    className={`block w-full text-left px-4 py-2.5 text-sm hover:bg-[#1a1f2e] ${
                      a.id === 'reset-all' ? 'text-[#f38ba8] border-t border-[#232838]' : 'text-[#cdd6f4]'
                    }`}
                  >
                    {a.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {(bulkRunning || (progress && progress.results && progress.results.length > 0)) && (
        <BulkProgress
          progress={progress}
          running={bulkRunning}
          onStop={stopBulk}
          onSkip={skipBulk}
        />
      )}

      <div className="flex items-center gap-3 mb-4 flex-wrap">
        <div className="flex rounded-lg border border-[#232838] overflow-hidden">
          {['pending', 'evaluated'].map((t) => (
            <button
              key={t}
              onClick={() => { setTab(t); setCompany('all'); setRole(''); setLocation('all'); setSourceFilter('all'); }}
              className={`px-4 py-1.5 text-sm capitalize ${
                tab === t ? 'bg-[#1a1f2e] text-[#a5b4fc]' : 'text-[#6b7391] hover:text-[#cdd6f4]'
              }`}
            >
              {t} ({t === 'pending' ? data.pending.length : data.evaluated.length})
            </button>
          ))}
        </div>

        <select value={company} onChange={(e) => setCompany(e.target.value)} className={selectClass}>
          <option value="all">All companies ({companies.length})</option>
          {companies.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>

        <input
          list="pipeline-roles"
          value={role}
          onChange={(e) => setRole(e.target.value)}
          placeholder="Filter by role"
          className={`${selectClass} min-w-[10rem]`}
        />
        <datalist id="pipeline-roles">
          {roles.map((r) => (
            <option key={r} value={r} />
          ))}
        </datalist>

        <select
          value={location}
          onChange={(e) => setLocation(e.target.value)}
          className={`${selectClass} max-w-[14rem]`}
        >
          <option value="all">All locations ({locations.length})</option>
          {locations.map(([l, n]) => (
            <option key={l} value={l}>{l} ({n})</option>
          ))}
        </select>

        <select value={sourceFilter} onChange={(e) => setSourceFilter(e.target.value)} className={`${selectClass} max-w-[14rem]`}>
          <option value="all">All sources ({sources.length})</option>
          {sources.map(([label, n]) => (
            <option key={label} value={label}>{label} ({n})</option>
          ))}
        </select>

        <select value={scoreFilter} onChange={(e) => setScoreFilter(e.target.value)} className={selectClass}>
          {SCORE_FILTERS.map((f) => (
            <option key={f.id} value={f.id}>{f.label}</option>
          ))}
        </select>

        <select value={age} onChange={(e) => setAge(e.target.value)} className={selectClass}>
          {AGE_FILTERS.map((f) => (
            <option key={f.id} value={f.id}>{f.label}</option>
          ))}
        </select>

        <select value={sortBy} onChange={(e) => setSortBy(e.target.value)} className={selectClass}>
          <option value="date">Sort by date</option>
          <option value="score">Sort by score</option>
        </select>

        <button
          onClick={() => setOrder((o) => (o === 'desc' ? 'asc' : 'desc'))}
          className="rounded-lg border border-[#232838] bg-[#11141d] px-3 py-1.5 text-sm text-[#cdd6f4] hover:bg-[#1a1f2e]"
          title="Toggle sort direction"
        >
          {sortBy === 'score'
            ? (order === 'desc' ? 'Highest first' : 'Lowest first')
            : (order === 'desc' ? 'Newest first' : 'Oldest first')}
        </button>

        {(company !== 'all' || role || location !== 'all' || sourceFilter !== 'all' || scoreFilter !== 'all' || age !== 'all') && (
          <button
            onClick={() => {
              setCompany('all');
              setRole('');
              setLocation('all');
              setSourceFilter('all');
              setScoreFilter('all');
              setAge('all');
            }}
            className="rounded-lg border border-[#3d2330] px-3 py-1.5 text-sm text-[#e8899f] hover:bg-[#2a1520]"
          >
            Clear filters
          </button>
        )}

        <span className="text-xs text-[#6b7391] ml-auto">
          Showing {filtered.length} of {jobs.length}
        </span>
      </div>

      <div className="grid gap-2">
        {filtered.length === 0 && (
          <p className="text-sm text-[#6b7391] py-10 text-center">
            {jobs.length === 0
              ? 'Nothing here. Run a scan to fill the inbox.'
              : 'No jobs match the current filters.'}
          </p>
        )}
        {filtered.map((job) => (
          <div
            key={job.id}
            className="flex items-center gap-4 rounded-xl border border-[#1a1f2e] bg-[#11141d] px-4 py-3 hover:border-[#2c3347] transition-colors"
          >
            <div className="min-w-0 flex-1">
              <a
                href={job.url}
                target="_blank"
                rel="noreferrer"
                className="text-sm font-medium text-[#dbe2f4] hover:text-[#8ab4ff] truncate block"
              >
                {job.title || job.role}
              </a>
              <p className="text-xs text-[#6b7391] mt-0.5">
                {(job.company || '').trim()}
                {job.location && (
                  <>
                    <span className="mx-1.5 text-[#2c3347]">|</span>
                    <span className="text-[#8a93b2]">{job.location}</span>
                  </>
                )}
                <span className="mx-1.5 text-[#2c3347]">|</span>
                {postedLabel(job.posted_date)}
                {job.posted_date && <span className="text-[#4a5169]"> ({job.posted_date})</span>}
                <span className="mx-1.5 text-[#2c3347]">|</span>
                <span className="text-[#7c8cff]">{sourceLabel(job.source)}</span>
              </p>
            </div>
            {job.pre_score != null && (
              <span
                className={`text-xs font-mono shrink-0 rounded-md border px-2 py-0.5 ${
                  job.pre_score >= 4
                    ? 'text-[#9ece8f] border-[#2a3d2a]'
                    : job.pre_score >= 3
                      ? 'text-[#e6cf8f] border-[#3d3823]'
                      : 'text-[#6b7391] border-[#232838]'
                }`}
                title="Triage score (cheap pre-screen, not a full evaluation)"
              >
                {job.pre_score}/5
              </span>
            )}
            {job.score && job.score !== 'null' && (
              <span className="text-xs font-mono text-[#9ece8f] shrink-0">{job.score}</span>
            )}
            <div className="flex gap-2 shrink-0">
              <ActionButton small onClick={() => act('apply', job.id)}>Mark applied</ActionButton>
              <ActionButton small danger onClick={() => act('discard', job.id)}>Discard</ActionButton>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function BulkProgress({ progress, running, onStop, onSkip }) {
  const total = progress?.total ?? 0;
  const done = progress?.results?.length ?? 0;
  const current = progress?.current;
  const pct = total ? Math.round((done / total) * 100) : 0;

  const statusColor = {
    evaluated: 'text-[#9ece8f]',
    skipped: 'text-[#e6cf8f]',
    failed: 'text-[#e8899f]',
  };

  return (
    <div className="mb-5 rounded-xl border border-[#232838] bg-[#11141d] p-4">
      <div className="flex items-center justify-between mb-3">
        <div>
          <p className="text-sm font-medium text-[#dbe2f4]">
            {running ? 'Evaluating jobs' : 'Last evaluation run'}
          </p>
          <p className="text-xs text-[#6b7391] mt-0.5">
            {done} of {total} processed{running ? '' : ' (finished)'}
          </p>
        </div>
        {running && (
          <button
            onClick={onStop}
            className="rounded-lg border border-[#3d2330] px-3 py-1.5 text-sm text-[#e8899f] hover:bg-[#2a1520]"
          >
            Stop after current
          </button>
        )}
      </div>

      <div className="h-1.5 w-full rounded bg-[#0b0e14] overflow-hidden mb-3">
        <div
          className="h-full rounded bg-[#7c8cff] transition-all"
          style={{ width: `${pct}%` }}
        />
      </div>

      {current && (
        <div className="flex items-center gap-3 rounded-lg border border-[#2c3347] bg-[#0e1119] px-3 py-2 mb-3">
          <span className="h-2 w-2 rounded-full bg-[#7c8cff] animate-pulse shrink-0" />
          <div className="min-w-0 flex-1">
            <p className="text-sm text-[#dbe2f4] truncate">
              {current.company} — {current.role}
            </p>
            <p className="text-xs text-[#6b7391]">Evaluating now...</p>
          </div>
          <button
            onClick={() => onSkip(current.id)}
            className="rounded-md border border-[#232838] px-2.5 py-1 text-xs text-[#e6cf8f] hover:bg-[#1a1f2e] shrink-0"
            title="Skip this role (applies before the next job starts)"
          >
            Skip
          </button>
        </div>
      )}

      {done > 0 && (
        <div className="max-h-44 overflow-y-auto space-y-1">
          {[...progress.results].reverse().map((r, i) => (
            <div key={`${r.id}-${i}`} className="flex items-center gap-2 text-xs px-1 py-0.5">
              <span className={`w-16 shrink-0 capitalize ${statusColor[r.status] || 'text-[#6b7391]'}`}>
                {r.status}
              </span>
              <span className="text-[#9aa4bf] truncate">
                {r.company} — {r.role}
              </span>
              {r.score && <span className="ml-auto font-mono text-[#9ece8f] shrink-0">{r.score}</span>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function ActionButton({ children, onClick, disabled, small, danger }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={`rounded-lg border px-3 ${small ? 'py-1 text-xs' : 'py-1.5 text-sm'} transition-colors ${
        danger
          ? 'border-[#3d2330] text-[#e8899f] hover:bg-[#2a1520]'
          : 'border-[#232838] text-[#a5b4fc] hover:bg-[#1a1f2e]'
      } disabled:opacity-40 disabled:cursor-not-allowed`}
    >
      {children}
    </button>
  );
}
