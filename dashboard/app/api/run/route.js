import { NextResponse } from 'next/server';
import { runScript, stopScript, isRunning } from '@/lib/runner';

export const dynamic = 'force-dynamic';

export async function GET() {
  return NextResponse.json({ running: isRunning() });
}

export async function POST(req) {
  const { script, action, maxAge, company, ids, limit, minScore, rescore } = await req.json();

  if (action === 'stop') {
    const stopped = stopScript();
    return NextResponse.json({ ok: stopped });
  }

  try {
    runScript(script, { maxAge, company, ids, limit, minScore, rescore });
    return NextResponse.json({ ok: true, script });
  } catch (e) {
    return NextResponse.json({ error: e.message }, { status: 409 });
  }
}
