'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'evaluated', label: 'Evaluated' },
  { id: 'applied', label: 'Applied' },
  { id: 'interview', label: 'Interview' },
  { id: 'top', label: 'Top rated' },
  { id: 'skip', label: 'Skipped' },
];

const STATUS_COLORS = {
  Evaluated: 'text-[#8ab4ff]',
  Applied: 'text-[#9ece8f]',
  Responded: 'text-[#8fd4c8]',
  Interview: 'text-[#e6cf8f]',
  Offer: 'text-[#c5a8f0]',
  Rejected: 'text-[#e8899f]',
  Discarded: 'text-[#6b7391]',
  SKIP: 'text-[#6b7391]',
};

function scoreValue(raw) {
  const m = (raw || '').match(/(\d+(?:\.\d+)?)\s*\/\s*5/);
  return m ? parseFloat(m[1]) : null;
}

export default function TrackerPage() {
  const [apps, setApps] = useState([]);
  const [statuses, setStatuses] = useState([]);
  const [filter, setFilter] = useState('all');
  const [sort, setSort] = useState('date');
  const [order, setOrder] = useState('desc');

  const load = useCallback(async () => {
    const res = await fetch('/api/tracker');
    const json = await res.json();
    setApps(json.apps);
    setStatuses(json.statuses);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const setStatus = async (id, status) => {
    await fetch('/api/tracker', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, status }),
    });
    load();
  };

  const clearTracker = async () => {
    if (!window.confirm('Delete ALL tracker entries? A backup is saved to data/backups/.')) return;
    await fetch('/api/maintenance', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'clear-tracker' }),
    });
    load();
  };

  const visible = useMemo(() => {
    let list = [...apps];
    if (filter === 'evaluated') list = list.filter((a) => /evaluated|pending/i.test(a.status));
    if (filter === 'applied') list = list.filter((a) => /applied|responded/i.test(a.status));
    if (filter === 'interview') list = list.filter((a) => /interview|offer/i.test(a.status));
    if (filter === 'top') list = list.filter((a) => (scoreValue(a.score) ?? 0) >= 4);
    if (filter === 'skip') list = list.filter((a) => /skip|discarded|rejected/i.test(a.status));

    const dir = order === 'asc' ? 1 : -1;
    list.sort((a, b) => {
      let cmp = 0;
      if (sort === 'score') cmp = (scoreValue(a.score) ?? -1) - (scoreValue(b.score) ?? -1);
      else if (sort === 'company') cmp = a.company.localeCompare(b.company);
      else if (sort === 'status') cmp = a.status.localeCompare(b.status);
      else cmp = a.date.localeCompare(b.date);
      return cmp * dir;
    });
    return list;
  }, [apps, filter, sort, order]);

  return (
    <div>
      <div className="flex items-start justify-between mb-6 flex-wrap gap-3">
        <div>
          <h2 className="text-xl font-semibold text-[#e2e8f4] tracking-tight">Tracker</h2>
          <p className="text-sm text-[#6b7391] mt-1">{apps.length} tracked applications</p>
        </div>
        <div className="flex gap-2 items-center">
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value)}
            className="rounded-lg border border-[#232838] bg-[#11141d] px-3 py-1.5 text-sm text-[#cdd6f4] focus:outline-none"
          >
            <option value="date">Sort by date</option>
            <option value="score">Sort by score</option>
            <option value="company">Sort by company</option>
            <option value="status">Sort by status</option>
          </select>
          <button
            onClick={() => setOrder((o) => (o === 'desc' ? 'asc' : 'desc'))}
            className="rounded-lg border border-[#232838] bg-[#11141d] px-3 py-1.5 text-sm text-[#cdd6f4] hover:bg-[#1a1f2e]"
          >
            {order === 'desc' ? 'Descending' : 'Ascending'}
          </button>
          <button
            onClick={clearTracker}
            className="rounded-lg border border-[#3d2330] px-3 py-1.5 text-sm text-[#e8899f] hover:bg-[#2a1520]"
          >
            Clear tracker
          </button>
        </div>
      </div>

      <div className="flex gap-1 mb-4 rounded-lg border border-[#232838] p-1 w-fit">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            onClick={() => setFilter(f.id)}
            className={`rounded-md px-3 py-1 text-xs ${
              filter === f.id ? 'bg-[#1a1f2e] text-[#a5b4fc]' : 'text-[#6b7391] hover:text-[#cdd6f4]'
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      <div className="overflow-x-auto rounded-xl border border-[#1a1f2e]">
        <table className="w-full text-sm">
          <thead>
            <tr className="bg-[#11141d] text-left text-xs text-[#6b7391] uppercase tracking-wide">
              <th className="px-4 py-3 font-medium">#</th>
              <th className="px-4 py-3 font-medium">Date</th>
              <th className="px-4 py-3 font-medium">Company</th>
              <th className="px-4 py-3 font-medium">Role</th>
              <th className="px-4 py-3 font-medium">Score</th>
              <th className="px-4 py-3 font-medium">Status</th>
              <th className="px-4 py-3 font-medium">Report</th>
              <th className="px-4 py-3 font-medium">Notes</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((app) => (
              <tr key={app.id} className="border-t border-[#1a1f2e] hover:bg-[#0e1119]">
                <td className="px-4 py-2.5 font-mono text-xs text-[#6b7391]">{app.id}</td>
                <td className="px-4 py-2.5 text-xs text-[#9aa4bf] whitespace-nowrap">{app.date}</td>
                <td className="px-4 py-2.5 font-medium text-[#dbe2f4]">{app.company}</td>
                <td className="px-4 py-2.5 text-[#9aa4bf] max-w-64 truncate">{app.role}</td>
                <td className="px-4 py-2.5 font-mono text-xs text-[#9ece8f]">{app.score}</td>
                <td className="px-4 py-2.5">
                  <select
                    value={statuses.includes(app.status) ? app.status : ''}
                    onChange={(e) => setStatus(app.id, e.target.value)}
                    className={`rounded-md border border-[#232838] bg-[#11141d] px-2 py-1 text-xs focus:outline-none ${
                      STATUS_COLORS[app.status] || 'text-[#cdd6f4]'
                    }`}
                  >
                    {!statuses.includes(app.status) && <option value="">{app.status}</option>}
                    {statuses.map((s) => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                </td>
                <td className="px-4 py-2.5">
                  {app.report ? (
                    <Link
                      href={`/reports?open=${encodeURIComponent(app.report)}`}
                      className="text-xs text-[#8ab4ff] hover:underline"
                    >
                      Open
                    </Link>
                  ) : (
                    <span className="text-xs text-[#3d4457]">None</span>
                  )}
                </td>
                <td className="px-4 py-2.5 text-xs text-[#6b7391] max-w-80 truncate">{app.notes}</td>
              </tr>
            ))}
            {visible.length === 0 && (
              <tr>
                <td colSpan={8} className="px-4 py-10 text-center text-sm text-[#6b7391]">
                  No applications match this filter.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
