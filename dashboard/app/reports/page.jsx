'use client';

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { marked } from 'marked';

const DATE_FILTERS = [
  { id: 'all', label: 'Any date' },
  { id: '7', label: 'Last 7 days' },
  { id: '30', label: 'Last 30 days' },
  { id: '90', label: 'Last 90 days' },
];

function daysAgo(dateStr) {
  if (!dateStr) return null;
  const t = Date.parse(dateStr);
  if (Number.isNaN(t)) return null;
  return Math.floor((Date.now() - t) / 86_400_000);
}

function ReportsView() {
  const [reports, setReports] = useState([]);
  const [content, setContent] = useState(null);
  const [query, setQuery] = useState('');
  const [company, setCompany] = useState('all');
  const [role, setRole] = useState('all');
  const [age, setAge] = useState('all');
  const [order, setOrder] = useState('desc');
  const params = useSearchParams();
  const router = useRouter();
  const open = params.get('open');

  const load = useCallback(async () => {
    const res = await fetch('/api/reports');
    const json = await res.json();
    setReports(json.reports || []);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!open) {
      setContent(null);
      return;
    }
    fetch(`/api/reports?name=${encodeURIComponent(open)}`)
      .then((r) => (r.ok ? r.json() : { content: '# Report not found' }))
      .then((j) => setContent(j.content));
  }, [open]);

  const clearReports = async () => {
    if (
      !window.confirm(
        'Delete ALL evaluation reports? Files are backed up to data/backups/ before removal.',
      )
    ) {
      return;
    }
    await fetch('/api/maintenance', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'clear-reports' }),
    });
    router.push('/reports');
    load();
  };

  const companies = useMemo(() => {
    const set = new Set(reports.map((r) => (r.company || '').trim()).filter(Boolean));
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [reports]);

  const roles = useMemo(() => {
    const set = new Set(reports.map((r) => (r.role || '').trim()).filter(Boolean));
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [reports]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    let list = reports;

    if (company !== 'all') {
      list = list.filter((r) => (r.company || '').trim() === company);
    }
    if (role !== 'all') {
      list = list.filter((r) => (r.role || '').trim() === role);
    }
    if (age !== 'all') {
      const maxDays = Number(age);
      list = list.filter((r) => {
        const d = daysAgo(r.date);
        return d !== null && d < maxDays;
      });
    }
    if (q) {
      list = list.filter(
        (r) =>
          r.name.toLowerCase().includes(q) ||
          (r.company || '').toLowerCase().includes(q) ||
          (r.role || '').toLowerCase().includes(q) ||
          (r.label || '').toLowerCase().includes(q),
      );
    }

    const dir = order === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      const da = a.date || '';
      const db = b.date || '';
      if (da && db && da !== db) return da < db ? -dir : dir;
      return a.label.localeCompare(b.label) * dir;
    });
  }, [reports, company, role, age, query, order]);

  const selectClass =
    'w-full rounded-lg border border-[#232838] bg-[#11141d] px-3 py-2 text-sm text-[#cdd6f4] focus:outline-none focus:border-[#3b4670]';

  return (
    <div className="flex gap-6 h-[calc(100vh-3rem)]">
      <div className="w-[22rem] shrink-0 flex flex-col min-h-0">
        <div className="flex items-start justify-between gap-2 mb-4">
          <div>
            <h2 className="text-xl font-semibold text-[#e2e8f4] tracking-tight">Reports</h2>
            <p className="text-sm text-[#6b7391] mt-1">{reports.length} evaluation reports</p>
          </div>
          <button
            onClick={clearReports}
            className="shrink-0 rounded-lg border border-[#3d2330] px-3 py-1.5 text-xs text-[#e8899f] hover:bg-[#2a1520]"
          >
            Clear all
          </button>
        </div>

        <div className="space-y-2 mb-3">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search company, role, or filename"
            className={selectClass}
          />
          <select value={company} onChange={(e) => setCompany(e.target.value)} className={selectClass}>
            <option value="all">All companies ({companies.length})</option>
            {companies.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
          <select value={role} onChange={(e) => setRole(e.target.value)} className={selectClass}>
            <option value="all">All roles ({roles.length})</option>
            {roles.map((r) => (
              <option key={r} value={r}>{r}</option>
            ))}
          </select>
          <div className="flex gap-2">
            <select value={age} onChange={(e) => setAge(e.target.value)} className={`${selectClass} flex-1`}>
              {DATE_FILTERS.map((f) => (
                <option key={f.id} value={f.id}>{f.label}</option>
              ))}
            </select>
            <button
              onClick={() => setOrder((o) => (o === 'desc' ? 'asc' : 'desc'))}
              className="shrink-0 rounded-lg border border-[#232838] bg-[#11141d] px-3 py-2 text-xs text-[#cdd6f4] hover:bg-[#1a1f2e] whitespace-nowrap"
            >
              {order === 'desc' ? 'Newest' : 'Oldest'}
            </button>
          </div>
        </div>

        <p className="text-xs text-[#6b7391] mb-2">
          Showing {filtered.length} of {reports.length}
        </p>

        <div className="flex-1 overflow-y-auto min-h-0 space-y-1.5 pr-1">
          {filtered.length === 0 && (
            <p className="text-sm text-[#6b7391] py-8 text-center">No reports match these filters.</p>
          )}
          {filtered.map((r) => {
            const active = open === r.name;
            return (
              <button
                key={r.name}
                type="button"
                onClick={() => router.push(`/reports?open=${encodeURIComponent(r.name)}`)}
                className={`w-full text-left rounded-xl border px-3 py-3 transition-colors ${
                  active
                    ? 'border-[#3b4670] bg-[#1a1f2e]'
                    : 'border-[#1a1f2e] bg-[#11141d] hover:border-[#2c3347]'
                }`}
              >
                <p className="text-sm font-medium text-[#dbe2f4] leading-snug break-words">
                  {r.company || 'Unknown company'}
                </p>
                <p className="text-sm text-[#9aa4bf] leading-snug break-words mt-0.5">
                  {r.role || r.label}
                </p>
                <div className="flex items-center gap-2 mt-1.5 text-xs text-[#6b7391]">
                  <span>{r.date || 'No date'}</span>
                  {r.score && (
                    <>
                      <span className="text-[#2c3347]">|</span>
                      <span className="text-[#9ece8f]">{r.score}</span>
                    </>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex-1 min-w-0 overflow-y-auto rounded-xl border border-[#1a1f2e] bg-[#0e1119] px-8 py-6">
        {content ? (
          <div
            className="report-md text-sm max-w-3xl"
            dangerouslySetInnerHTML={{ __html: marked.parse(content) }}
          />
        ) : (
          <p className="text-sm text-[#6b7391] mt-8 text-center">
            Select a report from the list to read it here.
          </p>
        )}
      </div>
    </div>
  );
}

export default function ReportsPage() {
  return (
    <Suspense>
      <ReportsView />
    </Suspense>
  );
}
