import { apiHandler } from '@/lib/kb/route.mjs';
import { respondToEngagement } from '@/lib/kb/engagements.mjs';

export const dynamic = 'force-dynamic';

export const POST = apiHandler(async ({ req, ctx, actor, params }) => {
  const body = await req.json().catch(() => ({}));
  return respondToEngagement(ctx, params.id, body, actor);
}, { roles: ['admin', 'curator', 'agent', 'submitter'] });
