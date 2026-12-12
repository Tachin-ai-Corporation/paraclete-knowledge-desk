import { apiHandler } from '@/lib/kb/route.mjs';
import { bulkRejectItems } from '@/lib/kb/reviews.mjs';

export const dynamic = 'force-dynamic';

export const POST = apiHandler(async ({ req, ctx, actor }) => {
  const body = await req.json().catch(() => ({}));
  return bulkRejectItems(ctx, {
    submissionIds: Array.isArray(body?.submissionIds) ? body.submissionIds : [],
    reviewIds: Array.isArray(body?.reviewIds) ? body.reviewIds : [],
    rejectAllRecommended: Boolean(body?.rejectAllRecommended),
    reason: String(body?.reason || '').trim(),
  }, actor);
}, { roles: ['admin', 'curator'] });
