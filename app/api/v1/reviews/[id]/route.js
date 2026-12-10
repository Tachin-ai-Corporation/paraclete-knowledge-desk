import { apiHandler } from '@/lib/kb/route.mjs';
import { getReview, updateReview } from '@/lib/kb/reviews.mjs';

export const dynamic = 'force-dynamic';

export const GET = apiHandler(async ({ ctx, params }) => {
  const res = await getReview(ctx, params.id);
  if (!res) throw Object.assign(new Error('Review not found'), { status: 404 });
  return res;
}, { roles: ['admin', 'curator', 'agent'] });

export const PATCH = apiHandler(async ({ req, ctx, actor, params }) => {
  const body = await req.json();
  const res = await updateReview(ctx, params.id, body || {}, actor);
  if (!res) throw Object.assign(new Error('Review not found'), { status: 404 });
  return res;
}, { roles: ['admin', 'curator', 'agent'] });
