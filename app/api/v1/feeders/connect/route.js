import { apiHandler } from '@/lib/kb/route.mjs';
import { connectDiscoveredAgent } from '@/lib/kb/agent-discovery.mjs';

export const dynamic = 'force-dynamic';

export const POST = apiHandler(async ({ req, ctx, actor }) => {
  const body = await req.json();
  return connectDiscoveredAgent(ctx, body, actor);
}, { roles: ['admin', 'curator', 'agent'] });
