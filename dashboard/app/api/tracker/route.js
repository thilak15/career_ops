import { NextResponse } from 'next/server';
import { readTracker, updateTrackerStatus, CANONICAL_STATUSES } from '@/lib/career-data';

export const dynamic = 'force-dynamic';

export async function GET() {
  return NextResponse.json({ apps: readTracker(), statuses: CANONICAL_STATUSES });
}

export async function POST(req) {
  const { id, status } = await req.json();
  try {
    const updated = updateTrackerStatus(id, status);
    if (!updated) return NextResponse.json({ error: 'Entry not found' }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ error: e.message }, { status: 400 });
  }
}
