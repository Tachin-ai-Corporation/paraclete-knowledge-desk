import { apiHandler } from '@/lib/kb/route.mjs';
import { listChases, upsertChase } from '@/lib/kb/chases.mjs';

export const dynamic = 'force-dynamic';

export const GET = apiHandler(async ({ req, ctx }) => {
  const url = new URL(req.url);
  return listChases(ctx, {
    status: url.searchParams.get('status') || '',
    sourceId: url.searchParams.get('sourceId') || '',
    limit: url.searchParams.get('limit') || 50,
  });
}, { roles: ['admin', 'curator', 'agent'] });

export const POST = apiHandler(async ({ req, ctx, actor }) => {
  const body = await req.json();
  return upsertChase(ctx, body || {}, actor);
}, { roles: ['admin', 'curator', 'agent'] });

export const PATCH = POST;
