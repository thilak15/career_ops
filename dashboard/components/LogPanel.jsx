'use client';

import { useEffect, useRef, useState } from 'react';

export default function LogPanel() {
  const [open, setOpen] = useState(false);
  const [lines, setLines] = useState([]);
  const bottomRef = useRef(null);

  useEffect(() => {
    const es = new EventSource('/api/logs');
    es.onmessage = (e) => {
      const line = JSON.parse(e.data);
      setLines((prev) => [...prev.slice(-499), line]);
    };
    return () => es.close();
  }, []);

  useEffect(() => {
    if (open) bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [lines, open]);

  return (
    <>
      <button
        onClick={() => setOpen(!open)}
        className="fixed bottom-4 right-4 z-50 rounded-full bg-[#1c2233] border border-[#2a2f3d] px-4 py-2 text-xs text-[#b4befe] hover:bg-[#232a40] shadow-lg"
      >
        {open ? 'Hide logs' : 'Logs'}
      </button>
      {open && (
        <div className="fixed bottom-16 right-4 z-50 w-[520px] max-w-[90vw] h-72 rounded-xl border border-[#2a2f3d] bg-[#0b0e14]/95 backdrop-blur shadow-2xl flex flex-col">
          <div className="px-4 py-2 border-b border-[#1e2230] text-xs text-[#6b7391]">
            Script output
          </div>
          <pre className="flex-1 overflow-y-auto px-4 py-2 text-[11px] leading-relaxed text-[#9aa4bf] whitespace-pre-wrap">
            {lines.join('') || 'No output yet. Run a script from the Pipeline page.'}
            <span ref={bottomRef} />
          </pre>
        </div>
      )}
    </>
  );
}
