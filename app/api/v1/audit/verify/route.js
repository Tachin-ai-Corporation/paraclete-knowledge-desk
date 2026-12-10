import { apiHandler } from '@/lib/kb/route.mjs';
import { verifyAuditChain } from '@/lib/desk-core/audit.mjs';

export const dynamic = 'force-dynamic';

export const GET = apiHandler(async ({ req, ctx }) => {
  const url = new URL(req.url);
  return verifyAuditChain(ctx, { day: url.searchParams.get('day') || '' });
}, { roles: ['admin', 'curator', 'agent'] });
