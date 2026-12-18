import { apiHandler } from '@/lib/kb/route.mjs';
import { applyConceptsToExistingKnowledge } from '@/lib/desk-core/company-knowledge.mjs';
import { newTraceId, recordAuditEvent } from '@/lib/desk-core/audit.mjs';

export const dynamic = 'force-dynamic';

export const POST = apiHandler(async ({ req, ctx, actor }) => {
  const body = await req.json().catch(() => ({}));
  const dryRun = body?.dryRun === true;
  const includePendingReviews = body?.includePendingReviews !== false;
  const result = await applyConceptsToExistingKnowledge(ctx, { actor, dryRun, includePendingReviews });
  if (!dryRun) {
    await recordAuditEvent(ctx, {
      traceId: newTraceId(),
      action: 'concepts.backfill_applied',
      summary: `Applied ${result.activeConcepts} concept rule(s): updated ${result.sourcesUpdated} sources, ${result.precedentsUpdated} precedents, ${result.pendingReviewsUpdated} pending reviews (${result.totalReplacements} replacements)`,
      actor,
      meta: {
        activeConcepts: result.activeConcepts,
        sourcesUpdated: result.sourcesUpdated,
        precedentsUpdated: result.precedentsUpdated,
        pendingReviewsUpdated: result.pendingReviewsUpdated,
        skippedProtected: result.skippedProtected,
        totalReplacements: result.totalReplacements,
        totalFlags: result.totalFlags,
      },
    });
  }
  return result;
}, { roles: ['admin', 'curator'] });
