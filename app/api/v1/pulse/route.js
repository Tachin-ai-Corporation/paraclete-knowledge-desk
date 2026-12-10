import { apiHandler } from '@/lib/kb/route.mjs';
import { listCompanySources, upsertCompanySource } from '@/lib/desk-core/company-knowledge.mjs';
import { newTraceId, recordAuditEvent } from '@/lib/desk-core/audit.mjs';

export const dynamic = 'force-dynamic';

export const GET = apiHandler(async ({ req, ctx }) => {
  const url = new URL(req.url);
  const category = url.searchParams.get('category') || '';
  const days = Number(url.searchParams.get('days') || 0);
  const q = String(url.searchParams.get('q') || '').trim().toLowerCase();
  const limit = Math.min(Math.max(Number(url.searchParams.get('limit') || 60), 1), 200);

  let items = await listCompanySources(ctx, { category, layer: 'pulse', sinceDays: days });
  if (q) {
    items = items.filter((s) =>
      `${s.title} ${s.abstract} ${(s.keyFacts || []).join(' ')} ${(s.tags || []).join(' ')} ${s.originAgent || ''}`
        .toLowerCase()
        .includes(q),
    );
  }
  return {
    count: items.length,
    items: items.slice(0, limit).map(({ chunks: _c, ...meta }) => meta),
  };
}, { roles: ['admin', 'curator', 'agent', 'submitter'] });

export const POST = apiHandler(async ({ req, ctx, actor }) => {
  const body = await req.json();
  if (!body.title || (!body.content && !body.summary && !body.abstract)) {
    throw Object.assign(new Error('title and content/summary are required'), { status: 400 });
  }
  const source = await upsertCompanySource(ctx, {
    ...body,
    kind: body.kind || 'agent_signal',
    knowledgeLayer: 'pulse',
    originType: body.originType || 'manual',
    syncedBy: actor.email || 'curator',
  });
  await recordAuditEvent(ctx, {
    traceId: newTraceId(),
    action: 'pulse.published',
    summary: `Published Live Pulse update "${source.title}" [${source.category}]`,
    actor,
    targetId: source.id,
    sourceId: source.id,
    tags: ['PULSE', source.category],
  });
  return { ok: true, item: source };
}, { roles: ['admin', 'curator', 'agent'] });
