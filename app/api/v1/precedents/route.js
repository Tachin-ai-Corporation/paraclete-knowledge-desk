import { apiHandler } from '@/lib/kb/route.mjs';
import {
  listCompanyPrecedents,
  parseCsvRows,
  parseQaRows,
  upsertCompanyPrecedent,
} from '@/lib/desk-core/company-knowledge.mjs';
import { newTraceId, recordAuditEvent } from '@/lib/desk-core/audit.mjs';

export const dynamic = 'force-dynamic';

export const GET = apiHandler(async ({ req, ctx }) => {
  const url = new URL(req.url);
  const category = url.searchParams.get('category') || '';
  const includeRetired = url.searchParams.get('includeRetired') === '1';
  const precedents = await listCompanyPrecedents(ctx, { category, includeRetired });
  return { count: precedents.length, precedents };
}, { roles: ['admin', 'curator', 'agent', 'submitter'] });

export const POST = apiHandler(async ({ req, ctx, actor }) => {
  const body = await req.json();
  if (body.csv) {
    const items = parseQaRows(parseCsvRows(body.csv), {
      defaultCategory: body.category || 'security',
      sourceRef: body.sourceRef || 'knowledge_desk_csv',
    });
    if (!items.length) throw Object.assign(new Error('No valid Question + Answer rows in CSV'), { status: 400 });
    const imported = [];
    for (const item of items) {
      imported.push(await upsertCompanyPrecedent(ctx, {
        ...item,
        sourceOrigin: 'qa_sheet',
        approvedBy: item.approvedBy || actor.email || 'curator',
        isSimulation: Boolean(body.isSimulation),
      }));
    }
    await recordAuditEvent(ctx, {
      traceId: newTraceId(),
      action: 'precedent.csv_imported',
      summary: `Imported ${imported.length} Q&A precedents from CSV`,
      actor,
    });
    return { ok: true, importedCount: imported.length, precedents: imported };
  }

  const precedent = await upsertCompanyPrecedent(ctx, {
    ...body,
    sourceOrigin: body.sourceOrigin || 'manual',
    approvedBy: body.approvedBy || actor.email || 'curator',
  });
  await recordAuditEvent(ctx, {
    traceId: newTraceId(),
    action: 'precedent.upserted',
    summary: `Upserted canonical precedent ${precedent.id}`,
    actor,
    targetId: precedent.id,
    precedentId: precedent.id,
  });
  return { ok: true, precedent };
}, { roles: ['admin', 'curator'] });
