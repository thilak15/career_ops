import { NextResponse } from 'next/server';
import {
  clearPipelineJobs,
  clearScanHistory,
  clearTracker,
  clearReports,
  resetEverything,
} from '@/lib/career-data';

export const dynamic = 'force-dynamic';

const ACTIONS = {
  'clear-pending': () => clearPipelineJobs('pending'),
  'clear-evaluated': () => clearPipelineJobs('evaluated'),
  'clear-pipeline': () => clearPipelineJobs('all'),
  'clear-history': () => clearScanHistory(),
  'clear-tracker': () => clearTracker(),
  'clear-reports': () => clearReports(),
  'reset-all': () => resetEverything(),
};

export async function POST(req) {
  const { action } = await req.json();
  const handler = ACTIONS[action];
  if (!handler) {
    return NextResponse.json({ error: `Unknown action: ${action}` }, { status: 400 });
  }
  try {
    handler();
    return NextResponse.json({ ok: true, action });
  } catch (e) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
