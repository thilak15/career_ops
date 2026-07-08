import { NextResponse } from 'next/server';
import { listReports, readReport } from '@/lib/career-data';

export const dynamic = 'force-dynamic';

export async function GET(req) {
  const name = new URL(req.url).searchParams.get('name');
  if (name) {
    const content = readReport(name);
    if (content === null) {
      return NextResponse.json({ error: 'Report not found' }, { status: 404 });
    }
    return NextResponse.json({ name, content });
  }
  return NextResponse.json({ reports: listReports() });
}
