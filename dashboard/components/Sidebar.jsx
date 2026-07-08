'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

function Icon({ name }) {
  const paths = {
    pipeline: <path d="M3 5h18M3 12h12M3 19h6" />,
    tracker: <path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01" />,
    reports: <path d="M7 3h8l4 4v14H7zM15 3v4h4M10 12h6M10 16h6" />,
    analytics: <path d="M4 20V10M10 20V4M16 20v-7M21 20H3" />,
  };
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {paths[name]}
    </svg>
  );
}

const NAV = [
  { href: '/pipeline', label: 'Pipeline', icon: 'pipeline' },
  { href: '/tracker', label: 'Tracker', icon: 'tracker' },
  { href: '/reports', label: 'Reports', icon: 'reports' },
  { href: '/analytics', label: 'Analytics', icon: 'analytics' },
];

export default function Sidebar() {
  const pathname = usePathname();
  return (
    <aside className="w-56 shrink-0 border-r border-[#1a1f2e] bg-[#0e1119] flex flex-col">
      <div className="px-5 py-6">
        <h1 className="text-base font-semibold text-[#e2e8f4] tracking-tight">Career Ops</h1>
        <p className="text-xs text-[#6b7391] mt-1">Job search pipeline</p>
      </div>
      <nav className="flex flex-col gap-1 px-3">
        {NAV.map(({ href, label, icon }) => {
          const active = pathname.startsWith(href);
          return (
            <Link
              key={href}
              href={href}
              className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors ${
                active
                  ? 'bg-[#1a1f2e] text-[#a5b4fc] font-medium'
                  : 'text-[#9aa4bf] hover:bg-[#141926] hover:text-[#cdd6f4]'
              }`}
            >
              <Icon name={icon} />
              {label}
            </Link>
          );
        })}
      </nav>
      <div className="mt-auto px-5 py-4 text-[10px] text-[#3d4457] uppercase tracking-wider">
        Local dashboard
      </div>
    </aside>
  );
}
