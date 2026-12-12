import { apiHandler } from '@/lib/kb/route.mjs';
import { connectVanta, disconnectVanta, getVantaStatus, updateVantaSettings } from '@/lib/kb/vanta-sync.mjs';

export const dynamic = 'force-dynamic';

export const GET = apiHandler(async ({ ctx }) => {
  return getVantaStatus(ctx);
}, { roles: ['admin', 'curator', 'agent'] });

export const POST = apiHandler(async ({ req, ctx, actor }) => {
  const body = await req.json();
  return connectVanta(ctx, body, actor);
}, { roles: ['admin', 'curator'] });

export const PATCH = apiHandler(async ({ req, ctx, actor }) => {
  const body = await req.json();
  return updateVantaSettings(ctx, body, actor);
}, { roles: ['admin', 'curator'] });

export const DELETE = apiHandler(async ({ ctx, actor }) => {
  return disconnectVanta(ctx, actor);
}, { roles: ['admin'] });
