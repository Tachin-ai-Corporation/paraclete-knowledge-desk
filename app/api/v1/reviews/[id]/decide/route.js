import { apiHandler } from '@/lib/kb/route.mjs';
import { decideReview } from '@/lib/kb/reviews.mjs';

export const dynamic = 'force-dynamic';

export const POST = apiHandler(async ({ req, ctx, actor, params }) => {
  const body = await req.json();
  const res = await decideReview(ctx, params.id, body || {}, actor);
  if (!res) throw Object.assign(new Error('Review not found'), { status: 404 });
  if (res.error) throw Object.assign(new Error(res.error), { status: res.status || 400, code: res.code });
  return res;
}, { roles: ['admin', 'curator'] });
