import { apiHandler } from '@/lib/kb/route.mjs';
import { reconcileWatchedSources } from '@/lib/kb/sync.mjs';

export const dynamic = 'force-dynamic';

export const POST = apiHandler(async ({ req, ctx, actor }) => {
  const body = await req.json().catch(() => ({}));
  return reconcileWatchedSources(ctx, {
    actor,
    mailboxOverride: body?.mailbox || '',
  });
}, { roles: ['admin', 'curator', 'agent'] });

export const GET = POST;
