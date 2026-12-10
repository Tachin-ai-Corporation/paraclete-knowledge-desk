import { apiHandler } from '@/lib/kb/route.mjs';
import { ingestAgentContribution } from '@/lib/kb/engagements.mjs';

export const dynamic = 'force-dynamic';

/**
 * OIDC-authenticated intake endpoint called by ANY Paraclete agent (`kb-submit` / `kb-feed-inbox`
 * / `kb-requests`) to push inbox summaries, email attachments, local/Drive files, operational
 * updates (`pulse`), or candidate core references into the central Knowledge Base.
 */
export const POST = apiHandler(async ({ req, ctx, actor }) => {
  const body = await req.json();
  return ingestAgentContribution(ctx, body, actor);
}, { roles: ['admin', 'curator', 'agent', 'submitter'] });
