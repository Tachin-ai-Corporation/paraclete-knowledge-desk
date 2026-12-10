import { apiHandler } from '@/lib/kb/route.mjs';
import { queryAuditEvents } from '@/lib/desk-core/audit.mjs';

export const dynamic = 'force-dynamic';

export const GET = apiHandler(async ({ req, ctx }) => {
  const url = new URL(req.url);
  return queryAuditEvents(ctx, {
    targetId: url.searchParams.get('targetId') || '',
    traceId: url.searchParams.get('traceId') || '',
    actionPrefix: url.searchParams.get('actionPrefix') || '',
    actorEmail: url.searchParams.get('actorEmail') || '',
    limit: url.searchParams.get('limit') || 100,
  });
}, { roles: ['admin', 'curator', 'agent'] });
