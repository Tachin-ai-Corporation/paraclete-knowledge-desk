import { apiHandler } from '@/lib/kb/route.mjs';
import {
  CATEGORICAL_SOURCE_PRESETS,
  normalizeCategory,
  normalizeLayer,
  upsertCompanySource,
} from '@/lib/desk-core/company-knowledge.mjs';
import { newTraceId, recordAuditEvent } from '@/lib/desk-core/audit.mjs';
import { extractDriveId } from '@/lib/desk-core/dwd-workspace.mjs';
import { createSubmission } from '@/lib/kb/submissions.mjs';

export const dynamic = 'force-dynamic';

export const POST = apiHandler(async ({ req, ctx, actor }) => {
  const body = await req.json();
  const preset = body.presetId
    ? CATEGORICAL_SOURCE_PRESETS.find((p) => p.id === body.presetId) || null
    : null;

  const title = String(body.title || preset?.title || '').trim();
  if (!title) throw Object.assign(new Error('title or presetId is required'), { status: 400 });

  const category = normalizeCategory(body.category || preset?.category || title, 'general');
  const knowledgeLayer = normalizeLayer(body.knowledgeLayer || preset?.knowledgeLayer || 'core', 'core');
  const driveId = body.drive ? extractDriveId(body.drive) : (body.driveId ? extractDriveId(body.driveId) : '');
  const kind = body.kind || preset?.kind || (driveId ? (String(body.drive || '').includes('/folders/') ? 'drive_folder' : 'drive_doc') : 'manual_doc');

  if (body.directPublish !== false && (actor.role === 'admin' || actor.role === 'curator') && !body.wakeCurator) {
    const source = await upsertCompanySource(ctx, {
      id: body.id || undefined,
      kind,
      knowledgeLayer,
      title,
      category,
      driveId: driveId || '',
      webViewLink: /^https?:\/\//i.test(String(body.drive || body.webViewLink || '')) ? String(body.drive || body.webViewLink).trim() : '',
      ownerEmail: body.ownerEmail || '',
      departmentOwner: body.departmentOwner || preset?.ownerRole || '',
      freshnessDays: Number(body.freshnessDays) || preset?.freshnessDays || (knowledgeLayer === 'pulse' ? 21 : 90),
      tags: Array.isArray(body.tags) ? body.tags : (preset?.tags || []),
      importQa: Boolean(body.importQa ?? preset?.importQa),
      content: body.content || '',
      summary: body.summary || (driveId ? 'Categorical Drive source registered — queued for sync.' : ''),
      syncedBy: actor.email || 'admin',
      isSimulation: Boolean(body.isSimulation),
    });

    await recordAuditEvent(ctx, {
      traceId: newTraceId(),
      action: 'category_source.added',
      summary: `Added categorical source "${source.title}" under [${knowledgeLayer}/${category}]`,
      actor,
      targetId: source.id,
      sourceId: source.id,
      tags: ['CATEGORICAL_SOURCE', knowledgeLayer, category],
    });

    return { ok: true, source };
  }

  return createSubmission(ctx, {
    kind: (body.importQa ?? preset?.importQa) ? 'qa_sheet' : 'source_doc',
    originApp: 'manual',
    sourceMatterRef: driveId ? `drive:${driveId}` : `preset:${preset?.id || category}`,
    isSimulation: Boolean(body.isSimulation),
    wakeCurator: body.wakeCurator !== false,
    rawPayload: {
      title,
      category,
      knowledgeLayer,
      driveId: driveId || '',
      webViewLink: /^https?:\/\//i.test(String(body.drive || body.webViewLink || '')) ? String(body.drive || body.webViewLink).trim() : '',
      ownerEmail: body.ownerEmail || '',
      departmentOwner: body.departmentOwner || preset?.ownerRole || '',
      contentPreview: body.content || body.contentPreview || '',
    },
  }, actor);
}, { roles: ['admin', 'curator'] });
