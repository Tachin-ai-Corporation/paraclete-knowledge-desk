import { apiHandler } from '@/lib/kb/route.mjs';
import {
  getCompanyConcept,
  retireCompanyConcept,
  upsertCompanyConcept,
} from '@/lib/desk-core/company-knowledge.mjs';
import { newTraceId, recordAuditEvent } from '@/lib/desk-core/audit.mjs';

export const dynamic = 'force-dynamic';

export const GET = apiHandler(async ({ ctx, params }) => {
  const concept = await getCompanyConcept(ctx, params.id);
  if (!concept) throw Object.assign(new Error('Concept not found'), { status: 404 });
  return { ok: true, concept };
}, { roles: ['admin', 'curator', 'agent', 'submitter'] });

export const PATCH = apiHandler(async ({ req, ctx, actor, params }) => {
  const existing = await getCompanyConcept(ctx, params.id);
  if (!existing) throw Object.assign(new Error('Concept not found'), { status: 404 });
  const body = await req.json();
  const concept = await upsertCompanyConcept(ctx, { ...existing, ...body, id: existing.id }, actor);
  await recordAuditEvent(ctx, {
    traceId: newTraceId(),
    action: 'concept.updated',
    summary: `Updated canonical concept ${concept.id} (${concept.canonical})`,
    actor,
    targetId: concept.id,
  });
  return { ok: true, concept };
}, { roles: ['admin', 'curator'] });

export const DELETE = apiHandler(async ({ req, ctx, actor, params }) => {
  let reason = '';
  try {
    const url = new URL(req.url);
    reason = url.searchParams.get('reason') || '';
    if (!reason && req.headers.get('content-type')?.includes('application/json')) {
      const body = await req.json().catch(() => null);
      if (body?.reason) reason = String(body.reason);
    }
  } catch {
    reason = '';
  }
  const concept = await retireCompanyConcept(ctx, params.id, { reason, actor });
  if (!concept) throw Object.assign(new Error('Concept not found'), { status: 404 });
  await recordAuditEvent(ctx, {
    traceId: newTraceId(),
    action: 'concept.retired',
    summary: `Retired canonical concept ${concept.id} (${concept.canonical})`,
    actor,
    targetId: concept.id,
  });
  return { ok: true, concept };
}, { roles: ['admin', 'curator'] });
