import { apiHandler } from '@/lib/kb/route.mjs';
import { retireCompanyPrecedent, upsertCompanyPrecedent } from '@/lib/desk-core/company-knowledge.mjs';
import { newTraceId, recordAuditEvent } from '@/lib/desk-core/audit.mjs';

export const dynamic = 'force-dynamic';

export const GET = apiHandler(async ({ ctx, params }) => {
  const precedent = await ctx.defaultDb.read(`company_precedents/${params.id}`);
  if (!precedent) throw Object.assign(new Error('Precedent not found'), { status: 404 });
  return { precedent };
}, { roles: ['admin', 'curator', 'agent', 'submitter'] });

export const PATCH = apiHandler(async ({ req, ctx, actor, params }) => {
  const cur = await ctx.defaultDb.read(`company_precedents/${params.id}`);
  if (!cur) throw Object.assign(new Error('Precedent not found'), { status: 404 });
  const body = await req.json();
  if (body.action === 'retire' || body.status === 'retired') {
    const retired = await retireCompanyPrecedent(ctx, params.id, {
      reason: body.reason || `Retired by ${actor.email}`,
      supersededBy: body.supersededBy || '',
    });
    await recordAuditEvent(ctx, {
      traceId: newTraceId(),
      action: 'precedent.retired',
      summary: `Retired precedent ${params.id}`,
      actor,
      targetId: params.id,
      precedentId: params.id,
    });
    return { ok: true, precedent: retired };
  }
  const updated = await upsertCompanyPrecedent(ctx, {
    ...cur,
    ...body,
    id: cur.id,
    approvedBy: actor.email || cur.approvedBy,
  });
  return { ok: true, precedent: updated };
}, { roles: ['admin', 'curator'] });

export const DELETE = apiHandler(async ({ ctx, actor, params }) => {
  const retired = await retireCompanyPrecedent(ctx, params.id, { reason: `Retired by ${actor.email}` });
  if (!retired) throw Object.assign(new Error('Precedent not found'), { status: 404 });
  await recordAuditEvent(ctx, {
    traceId: newTraceId(),
    action: 'precedent.retired',
    summary: `Retired precedent ${params.id}`,
    actor,
    targetId: params.id,
    precedentId: params.id,
  });
  return { ok: true, precedent: retired };
}, { roles: ['admin', 'curator'] });
