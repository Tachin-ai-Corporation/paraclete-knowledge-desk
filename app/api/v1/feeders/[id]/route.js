import { apiHandler } from '@/lib/kb/route.mjs';
import { deleteFeeder, upsertFeeder } from '@/lib/kb/feeders.mjs';

export const dynamic = 'force-dynamic';

export const PATCH = apiHandler(async ({ req, ctx, actor, params }) => {
  const body = await req.json();
  return upsertFeeder(ctx, { ...body, id: params.id }, actor);
}, { roles: ['admin', 'curator'] });

export const DELETE = apiHandler(async ({ ctx, actor, params }) => {
  const res = await deleteFeeder(ctx, params.id, actor);
  if (!res) throw Object.assign(new Error('Feeder not found'), { status: 404 });
  return res;
}, { roles: ['admin', 'curator'] });
