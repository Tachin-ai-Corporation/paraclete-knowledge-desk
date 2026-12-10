import { apiHandler } from '@/lib/kb/route.mjs';
import { promotePulseToCore } from '@/lib/desk-core/company-knowledge.mjs';
import { newTraceId, recordAuditEvent } from '@/lib/desk-core/audit.mjs';

export const dynamic = 'force-dynamic';

export const POST = apiHandler(async ({ req, ctx, actor, params }) => {
  const body = await req.json().catch(() => ({}));
  const promoted = await promotePulseToCore(ctx, params.id, {
    ...body,
    promotedBy: actor.email || 'curator',
  });
  if (!promoted) throw Object.assign(new Error('Pulse item not found'), { status: 404 });

  await recordAuditEvent(ctx, {
    traceId: newTraceId(),
    action: 'pulse.promoted_to_core',
    summary: `Promoted "${promoted.title}" from Live Pulse into Core Canon [${promoted.category}]`,
    actor,
    targetId: promoted.id,
    sourceId: promoted.id,
    tags: ['PROMOTE_TO_CORE', promoted.category],
  });
  return { ok: true, source: promoted };
}, { roles: ['admin', 'curator'] });
