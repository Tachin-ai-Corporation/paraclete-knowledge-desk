import { apiHandler } from '@/lib/kb/route.mjs';
import { resolveContradiction } from '@/lib/kb/contradictions.mjs';

export const dynamic = 'force-dynamic';

export const POST = apiHandler(async ({ req, ctx, actor, params }) => {
  const body = await req.json();
  const res = await resolveContradiction(ctx, params.id, body || {}, actor);
  if (!res) throw Object.assign(new Error('Contradiction not found'), { status: 404 });
  return res;
}, { roles: ['admin', 'curator', 'agent'] });
