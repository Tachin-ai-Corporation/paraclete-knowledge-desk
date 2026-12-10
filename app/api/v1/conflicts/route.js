import { apiHandler } from '@/lib/kb/route.mjs';
import { listContradictions, reportContradiction } from '@/lib/kb/contradictions.mjs';

export const dynamic = 'force-dynamic';

export const GET = apiHandler(async ({ req, ctx }) => {
  const url = new URL(req.url);
  return listContradictions(ctx, {
    status: url.searchParams.get('status') || '',
    limit: url.searchParams.get('limit') || 50,
  });
}, { roles: ['admin', 'curator', 'agent'] });

export const POST = apiHandler(async ({ req, ctx, actor }) => {
  const body = await req.json();
  return reportContradiction(ctx, body || {}, actor);
}, { roles: ['admin', 'curator', 'agent'] });
