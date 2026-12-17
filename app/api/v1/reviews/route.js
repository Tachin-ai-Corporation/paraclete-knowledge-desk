import { apiHandler } from '@/lib/kb/route.mjs';
import { listReviews, stageReview } from '@/lib/kb/reviews.mjs';

export const dynamic = 'force-dynamic';

export const GET = apiHandler(async ({ req, ctx }) => {
  const url = new URL(req.url);
  const summaryParam = url.searchParams.get('summary');
  return listReviews(ctx, {
    status: url.searchParams.get('status') || '',
    actionType: url.searchParams.get('actionType') || '',
    limit: url.searchParams.get('limit') || 50,
    summary: summaryParam === '1' || summaryParam === 'true',
  });
}, { roles: ['admin', 'curator', 'agent'] });

export const POST = apiHandler(async ({ req, ctx, actor }) => {
  const body = await req.json();
  return stageReview(ctx, body || {}, actor);
}, { roles: ['admin', 'curator', 'agent'] });
