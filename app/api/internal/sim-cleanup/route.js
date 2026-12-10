import { apiHandler } from '@/lib/kb/route.mjs';
import { cleanupSimulationAll } from '@/lib/kb/simulation.mjs';

export const dynamic = 'force-dynamic';

export const POST = apiHandler(async ({ ctx, actor }) => {
  return cleanupSimulationAll(ctx, actor);
}, { roles: ['admin', 'curator'] });
