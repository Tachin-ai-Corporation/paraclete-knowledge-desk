import { NextResponse } from 'next/server';
import { apiHandler } from '@/lib/kb/route.mjs';
import { listCompanyConcepts, upsertCompanyConcept } from '@/lib/desk-core/company-knowledge.mjs';
import { newTraceId, recordAuditEvent } from '@/lib/desk-core/audit.mjs';

export const dynamic = 'force-dynamic';

export const GET = apiHandler(async ({ req, ctx }) => {
  const url = new URL(req.url);
  const kind = url.searchParams.get('kind') || '';
  const includeRetired = url.searchParams.get('includeRetired') === '1';
  const limit = Number(url.searchParams.get('limit') || 200);
  const concepts = await listCompanyConcepts(ctx, { kind, includeRetired, limit });
  return { ok: true, total: concepts.length, count: concepts.length, concepts };
}, { roles: ['admin', 'curator', 'agent', 'submitter'] });

export const POST = apiHandler(async ({ req, ctx, actor }) => {
  const body = await req.json();
  const concept = await upsertCompanyConcept(ctx, body, actor);
  await recordAuditEvent(ctx, {
    traceId: newTraceId(),
    action: 'concept.upserted',
    summary: `Upserted canonical concept ${concept.id} (${concept.canonical})`,
    actor,
    targetId: concept.id,
    meta: { canonical: concept.canonical, aliases: concept.aliases, mode: concept.mode },
  });
  return NextResponse.json({ ok: true, concept }, { status: 201 });
}, { roles: ['admin', 'curator'] });
