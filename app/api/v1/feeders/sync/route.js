import { apiHandler } from '@/lib/kb/route.mjs';
import { syncAllInboxFeeders } from '@/lib/kb/inbox-sync.mjs';
import { reconcileWatchedSources } from '@/lib/kb/sync.mjs';

export const dynamic = 'force-dynamic';

export const POST = apiHandler(async ({ req, ctx, actor }) => {
  const body = await req.json().catch(() => ({}));
  if (body.feederId) {
    return syncAllInboxFeeders(ctx, {
      feederId: body.feederId,
      maxResults: Number(body.maxResults) || 20,
      actor,
    });
  }
  return reconcileWatchedSources(ctx, { actor, mailboxOverride: body.mailbox || '' });
}, { roles: ['admin', 'curator', 'agent'] });
