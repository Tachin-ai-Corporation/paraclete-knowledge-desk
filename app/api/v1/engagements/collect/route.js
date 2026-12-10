import { apiHandler } from '@/lib/kb/route.mjs';
import { collectSpokeEngagementReplies } from '@/lib/kb/engagements.mjs';

export const dynamic = 'force-dynamic';

export const POST = apiHandler(async ({ ctx, actor }) => (
  collectSpokeEngagementReplies(ctx, actor)
), { roles: ['admin', 'curator', 'agent'] });
