import { apiHandler } from '@/lib/kb/route.mjs';
import { bulkApproveItems } from '@/lib/kb/reviews.mjs';

export const dynamic = 'force-dynamic';

export const POST = apiHandler(async ({ req, ctx, actor }) => {
  const body = await req.json().catch(() => ({}));
  return bulkApproveItems(ctx, {
    submissionIds: Array.isArray(body?.submissionIds) ? body.submissionIds : [],
    reviewIds: Array.isArray(body?.reviewIds) ? body.reviewIds : [],
    approveAllRecommended: Boolean(body?.approveAllRecommended),
    overridesByReviewId: body?.overridesByReviewId && typeof body.overridesByReviewId === 'object' ? body.overridesByReviewId : {},
    comment: String(body?.comment || '').trim(),
  }, actor);
}, { roles: ['admin', 'curator'] });
