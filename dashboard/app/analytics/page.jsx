'use client';

import { useEffect, useState } from 'react';

export default function AnalyticsPage() {
  const [data, setData] = useState(null);

  useEffect(() => {
    fetch('/api/analytics')
      .then((r) => r.json())
      .then(setData);
  }, []);

  if (!data) return <p className="text-sm text-[#6b7391]">Loading analytics…</p>;

  const { totals, funnel, scoreDistribution, conversion, weeklyActivity, statusCounts } = data;
  const funnelMax = Math.max(1, ...funnel.map((f) => f.count));
  const distMax = Math.max(1, ...scoreDistribution.map((b) => b.count));
  const weekMax = Math.max(1, ...weeklyActivity.map((w) => w.count));

  return (
    <div>
      <h2 className="text-xl font-semibold text-[#e2e8f4] tracking-tight mb-6">Analytics</h2>

      <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-8">
        <Stat label="Tracked" value={totals.tracked} />
        <Stat label="Reports" value={totals.reports} />
        <Stat label="Inbox pending" value={totals.pendingInbox} />
        <Stat label="Avg score" value={totals.avgScore ?? '—'} />
        <Stat label="Top score" value={totals.topScore ?? '—'} />
      </div>

      <div className="grid lg:grid-cols-2 gap-6">
        <Card title="Pipeline funnel">
          {funnel.map((f) => (
            <Bar key={f.stage} label={f.stage} count={f.count} max={funnelMax} color="#89b4fa" />
          ))}
        </Card>

        <Card title="Conversion rates (% of applied)">
          <div className="grid grid-cols-3 gap-3 mt-2">
            <Rate label="Response" value={conversion.response} />
            <Rate label="Interview" value={conversion.interview} />
            <Rate label="Offer" value={conversion.offer} />
          </div>
          <div className="mt-6">
            <p className="text-xs text-[#6b7391] mb-2">Status breakdown</p>
            <div className="flex flex-wrap gap-2">
              {Object.entries(statusCounts)
                .filter(([, c]) => c > 0)
                .map(([s, c]) => (
                  <span
                    key={s}
                    className="rounded-full border border-[#2a2f3d] px-3 py-1 text-xs text-[#9aa4bf]"
                  >
                    {s} · {c}
                  </span>
                ))}
            </div>
          </div>
        </Card>

        <Card title="Score distribution">
          {scoreDistribution.map((b) => (
            <Bar key={b.label} label={b.label} count={b.count} max={distMax} color="#a6e3a1" />
          ))}
        </Card>

        <Card title="Weekly activity (last 8 weeks)">
          <div className="flex items-end gap-2 h-40 mt-2">
            {weeklyActivity.map((w) => (
              <div key={w.week} className="flex-1 flex flex-col items-center gap-1">
                <span className="text-[10px] text-[#6b7391]">{w.count || ''}</span>
                <div
                  className="w-full rounded-t bg-[#cba6f7]/70"
                  style={{ height: `${(w.count / weekMax) * 100}%`, minHeight: w.count ? 4 : 1 }}
                />
                <span className="text-[9px] text-[#3d4457] rotate-0">{w.week.slice(5)}</span>
              </div>
            ))}
          </div>
        </Card>
      </div>
    </div>
  );
}

function Stat({ label, value }) {
  return (
    <div className="rounded-xl border border-[#1e2230] bg-[#11141d] px-4 py-3">
      <p className="text-xs text-[#6b7391]">{label}</p>
      <p className="text-2xl font-bold text-[#e2e8f4] mt-1">{value}</p>
    </div>
  );
}

function Card({ title, children }) {
  return (
    <div className="rounded-xl border border-[#1e2230] bg-[#11141d] px-5 py-4">
      <h3 className="text-sm font-semibold text-[#b4befe] mb-3">{title}</h3>
      {children}
    </div>
  );
}

function Bar({ label, count, max, color }) {
  return (
    <div className="flex items-center gap-3 py-1">
      <span className="w-24 shrink-0 text-xs text-[#9aa4bf]">{label}</span>
      <div className="flex-1 h-4 rounded bg-[#0b0e14] overflow-hidden">
        <div
          className="h-full rounded"
          style={{ width: `${(count / max) * 100}%`, background: color, opacity: 0.75 }}
        />
      </div>
      <span className="w-8 text-right text-xs font-mono text-[#cdd6f4]">{count}</span>
    </div>
  );
}

function Rate({ label, value }) {
  return (
    <div className="rounded-lg border border-[#2a2f3d] px-3 py-3 text-center">
      <p className="text-xl font-bold text-[#f9e2af]">{value}%</p>
      <p className="text-[10px] text-[#6b7391] mt-1">{label}</p>
    </div>
  );
}
