import { apiHandler } from '@/lib/kb/route.mjs';
import { discoverParacleteAgents } from '@/lib/kb/agent-discovery.mjs';

export const dynamic = 'force-dynamic';

export const GET = apiHandler(async ({ ctx }) => (
  discoverParacleteAgents(ctx, { refresh: false, probeMailboxes: false })
), { roles: ['admin', 'curator', 'agent', 'submitter'] });

export const POST = apiHandler(async ({ ctx }) => (
  discoverParacleteAgents(ctx, { refresh: true, probeMailboxes: true })
), { roles: ['admin', 'curator', 'agent'] });
