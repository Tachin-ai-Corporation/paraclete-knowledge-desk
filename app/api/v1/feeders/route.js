import { apiHandler } from '@/lib/kb/route.mjs';
import { listFeeders, upsertFeeder } from '@/lib/kb/feeders.mjs';

export const dynamic = 'force-dynamic';

export const GET = apiHandler(async ({ ctx }) => {
  const feeders = await listFeeders(ctx);
  return { count: feeders.length, feeders };
}, { roles: ['admin', 'curator', 'agent', 'submitter'] });

export const POST = apiHandler(async ({ req, ctx, actor }) => {
  const body = await req.json();
  return upsertFeeder(ctx, body, actor);
}, { roles: ['admin', 'curator', 'agent'] });
