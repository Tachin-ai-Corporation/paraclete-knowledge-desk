import { apiHandler } from '@/lib/kb/route.mjs';
import { listCompanySources, upsertCompanySource } from '@/lib/desk-core/company-knowledge.mjs';
import { createSubmission } from '@/lib/kb/submissions.mjs';
import { extractDriveId } from '@/lib/desk-core/dwd-workspace.mjs';
import { newTraceId, recordAuditEvent } from '@/lib/desk-core/audit.mjs';

export const dynamic = 'force-dynamic';

export const GET = apiHandler(async ({ req, ctx }) => {
  const url = new URL(req.url);
  const category = url.searchParams.get('category') || '';
  const layer = url.searchParams.get('layer') || '';
  const sinceDays = Number(url.searchParams.get('days') || 0);
  const includeArchived = url.searchParams.get('includeArchived') === '1';
  const sources = await listCompanySources(ctx, { category, layer, sinceDays, includeArchived });
  return {
    count: sources.length,
    sources: sources.map(({ chunks: _c, ...meta }) => meta),
  };
}, { roles: ['admin', 'curator', 'agent', 'submitter'] });

export const POST = apiHandler(async ({ req, ctx, actor }) => {
  const body = await req.json();
  const driveId = body.drive ? extractDriveId(body.drive) : (body.driveId ? extractDriveId(body.driveId) : '');

  if (body.directPublish === true && (actor.role === 'admin' || actor.role === 'agent' || actor.role === 'curator')) {
    const source = await upsertCompanySource(ctx, {
      ...body,
      ...(driveId ? { driveId } : {}),
      syncedBy: actor.email || 'curator',
    });
    await recordAuditEvent(ctx, {
      traceId: newTraceId(),
      action: 'source.upserted',
      summary: `Upserted canonical source ${source.id} (${source.title})`,
      actor,
      targetId: source.id,
      sourceId: source.id,
    });
    return { ok: true, source };
  }

  return createSubmission(ctx, {
    kind: body.qaSheet ? 'qa_sheet' : 'source_doc',
    originApp: body.originApp || 'manual',
    sourceMatterRef: driveId ? `drive:${driveId}` : (body.sourceRef || ''),
    isSimulation: Boolean(body.isSimulation),
    wakeCurator: body.wakeCurator,
    rawPayload: {
      title: body.title || (driveId ? `Drive Source (${driveId.slice(0, 8)})` : 'Reference Document'),
      category: body.category || 'general',
      knowledgeLayer: body.knowledgeLayer || body.layer || 'core',
      driveId: driveId || '',
      webViewLink: /^https?:\/\//i.test(String(body.drive || body.webViewLink || '')) ? String(body.drive || body.webViewLink).trim() : '',
      ownerEmail: body.ownerEmail || '',
      departmentOwner: body.departmentOwner || '',
      contentPreview: body.content || body.contentPreview || '',
    },
  }, actor);
}, { roles: ['admin', 'curator', 'agent'] });
