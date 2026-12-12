import { apiHandler } from '@/lib/kb/route.mjs';
import { syncVantaConnector } from '@/lib/kb/vanta-sync.mjs';

export const dynamic = 'force-dynamic';

export const POST = apiHandler(async ({ ctx, actor }) => {
  return syncVantaConnector(ctx, { force: true, actor });
}, { roles: ['admin', 'curator', 'agent'] });
