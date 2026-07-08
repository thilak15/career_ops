import { NextResponse } from 'next/server';
import { computeAnalytics } from '@/lib/career-data';

export const dynamic = 'force-dynamic';

export async function GET() {
  return NextResponse.json(computeAnalytics());
}
