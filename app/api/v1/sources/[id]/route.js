import { apiHandler } from '@/lib/kb/route.mjs';
import { archiveCompanySource, getCompanySource, upsertCompanySource } from '@/lib/desk-core/company-knowledge.mjs';
import { newTraceId, recordAuditEvent } from '@/lib/desk-core/audit.mjs';

export const dynamic = 'force-dynamic';

export const GET = apiHandler(async ({ ctx, params }) => {
  const source = await getCompanySource(ctx, params.id);
  if (!source) throw Object.assign(new Error('Source not found'), { status: 404 });
  return { source };
}, { roles: ['admin', 'curator', 'agent', 'submitter'] });

export const PATCH = apiHandler(async ({ req, ctx, actor, params }) => {
  const cur = await getCompanySource(ctx, params.id);
  if (!cur) throw Object.assign(new Error('Source not found'), { status: 404 });
  const body = await req.json();
  const source = await upsertCompanySource(ctx, {
    id: cur.id,
    title: body.title || cur.title,
    category: body.category || cur.category,
    ownerEmail: body.ownerEmail !== undefined ? body.ownerEmail : cur.ownerEmail,
    departmentOwner: body.departmentOwner !== undefined ? body.departmentOwner : cur.departmentOwner,
    freshnessDays: body.freshnessDays !== undefined ? body.freshnessDays : cur.freshnessDays,
    status: body.status || cur.status,
    verifiedAt: body.verifiedAt || cur.verifiedAt,
    syncedBy: actor.email || cur.syncedBy,
  });
  await recordAuditEvent(ctx, {
    traceId: newTraceId(),
    action: 'source.updated',
    summary: `Updated source metadata for ${source.id}`,
    actor,
    targetId: source.id,
    sourceId: source.id,
  });
  return { ok: true, source };
}, { roles: ['admin', 'curator', 'agent'] });

export const DELETE = apiHandler(async ({ ctx, actor, params }) => {
  const archived = await archiveCompanySource(ctx, params.id);
  if (!archived) throw Object.assign(new Error('Source not found'), { status: 404 });
  await recordAuditEvent(ctx, {
    traceId: newTraceId(),
    action: 'source.archived',
    summary: `Archived source ${archived.id}`,
    actor,
    targetId: archived.id,
    sourceId: archived.id,
  });
  return { ok: true, source: archived };
}, { roles: ['admin', 'curator'] });
