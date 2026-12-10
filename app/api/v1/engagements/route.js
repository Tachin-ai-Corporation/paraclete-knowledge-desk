import { apiHandler } from '@/lib/kb/route.mjs';
import { createEngagement, listDueEngagementFeeders, listEngagements } from '@/lib/kb/engagements.mjs';

export const dynamic = 'force-dynamic';

export const GET = apiHandler(async ({ req, ctx }) => {
  const { searchParams } = new URL(req.url);
  if (searchParams.get('dueOnly') === 'true') {
    return listDueEngagementFeeders(ctx);
  }
  return listEngagements(ctx, {
    status: searchParams.get('status') || '',
    feederId: searchParams.get('feederId') || '',
    projectId: searchParams.get('projectId') || '',
    limit: Number(searchParams.get('limit')) || 50,
  });
}, { roles: ['admin', 'curator', 'agent', 'submitter'] });

export const POST = apiHandler(async ({ req, ctx, actor }) => {
  const body = await req.json().catch(() => ({}));
  return createEngagement(ctx, body, actor);
}, { roles: ['admin', 'curator', 'agent'] });
