import { apiHandler } from '@/lib/kb/route.mjs';
import { createSubmission, listSubmissions } from '@/lib/kb/submissions.mjs';

export const dynamic = 'force-dynamic';

export const GET = apiHandler(async ({ req, ctx }) => {
  const url = new URL(req.url);
  const summaryParam = url.searchParams.get('summary');
  return listSubmissions(ctx, {
    status: url.searchParams.get('status') || '',
    kind: url.searchParams.get('kind') || '',
    originApp: url.searchParams.get('originApp') || '',
    limit: url.searchParams.get('limit') || 50,
    summary: summaryParam === '1' || summaryParam === 'true',
  });
}, { roles: ['admin', 'curator', 'agent', 'submitter'] });

export const POST = apiHandler(async ({ req, ctx, actor }) => {
  const body = await req.json();
  return createSubmission(ctx, body || {}, actor);
}, { roles: ['admin', 'curator', 'agent', 'submitter'] });
