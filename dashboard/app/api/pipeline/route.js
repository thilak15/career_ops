import { NextResponse } from 'next/server';
import { readPipeline, removePipelineJob, markPipelineJobApplied } from '@/lib/career-data';

export const dynamic = 'force-dynamic';

export async function GET() {
  const jobs = readPipeline();
  return NextResponse.json({
    pending: jobs.filter((j) => j.status === 'pending'),
    evaluated: jobs.filter((j) => j.status === 'evaluated'),
  });
}

export async function POST(req) {
  const { action, id } = await req.json();
  const jobs = readPipeline();
  const job = jobs.find((j) => j.id === id);

  if (action === 'discard') {
    removePipelineJob(id);
    return NextResponse.json({ ok: true });
  }
  if (action === 'apply') {
    if (!job) return NextResponse.json({ error: 'Job not found' }, { status: 404 });
    markPipelineJobApplied(job);
    return NextResponse.json({ ok: true });
  }
  return NextResponse.json({ error: 'Unknown action' }, { status: 400 });
}
