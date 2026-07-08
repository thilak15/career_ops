import { NextResponse } from 'next/server';
import { readBulkProgress, requestBulkStop, requestBulkSkip } from '@/lib/career-data';
import { isRunning } from '@/lib/runner';

export const dynamic = 'force-dynamic';

export async function GET() {
  return NextResponse.json({
    running: isRunning() === 'bulk-evaluate',
    progress: readBulkProgress(),
  });
}

export async function POST(req) {
  const { action, id } = await req.json();
  if (action === 'stop') {
    requestBulkStop();
    return NextResponse.json({ ok: true });
  }
  if (action === 'skip' && id) {
    requestBulkSkip(id);
    return NextResponse.json({ ok: true });
  }
  return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
}
