import { apiHandler } from '@/lib/kb/route.mjs';
import { addKnowledgeNote, deleteKnowledgeNote } from '@/lib/desk-core/company-knowledge.mjs';
import { newTraceId, recordAuditEvent } from '@/lib/desk-core/audit.mjs';

export const dynamic = 'force-dynamic';

export const GET = apiHandler(async ({ req, ctx }) => {
  const url = new URL(req.url);
  const itemId = String(url.searchParams.get('itemId') || '').trim();
  const kind = url.searchParams.get('kind') === 'precedent' ? 'precedent' : 'source';
  if (!itemId) throw Object.assign(new Error('itemId is required'), { status: 400 });
  const db = ctx.defaultDb || ctx.db;
  const col = kind === 'precedent' ? 'company_precedents' : 'company_sources';
  const doc = await db.read(`${col}/${itemId}`);
  if (!doc) throw Object.assign(new Error('Knowledge item not found'), { status: 404 });
  const notes = Array.isArray(doc.notes) ? doc.notes : [];
  return { itemId, kind, notes, count: notes.length };
}, { roles: ['admin', 'curator', 'agent', 'submitter'] });

export const POST = apiHandler(async ({ req, ctx, actor }) => {
  const body = await req.json();
  const itemId = String(body.itemId || '').trim();
  const kind = body.kind === 'precedent' ? 'precedent' : 'source';
  const res = await addKnowledgeNote(ctx, {
    itemId,
    kind,
    text: body.text,
    author: { email: actor.email, name: actor.name || actor.email },
  });
  await recordAuditEvent(ctx, {
    traceId: newTraceId(),
    action: 'note.added',
    summary: `Added note to ${kind} ${itemId}`,
    actor,
    targetId: itemId,
    ...(kind === 'source' ? { sourceId: itemId } : { precedentId: itemId }),
    tags: ['NOTE', kind],
  });
  return { ok: true, note: res.note, notes: res.notes, count: res.notes.length };
}, { roles: ['admin', 'curator', 'submitter'] });

export const DELETE = apiHandler(async ({ req, ctx, actor }) => {
  const url = new URL(req.url);
  const body = await req.json().catch(() => ({}));
  const itemId = String(url.searchParams.get('itemId') || body.itemId || '').trim();
  const noteId = String(url.searchParams.get('noteId') || body.noteId || '').trim();
  const kind = (url.searchParams.get('kind') || body.kind) === 'precedent' ? 'precedent' : 'source';
  const res = await deleteKnowledgeNote(ctx, { itemId, kind, noteId, actor });
  await recordAuditEvent(ctx, {
    traceId: newTraceId(),
    action: 'note.deleted',
    summary: `Deleted note ${noteId} from ${kind} ${itemId}`,
    actor,
    targetId: itemId,
    ...(kind === 'source' ? { sourceId: itemId } : { precedentId: itemId }),
    tags: ['NOTE', kind],
  });
  return { ok: true, notes: res.notes, count: res.notes.length };
}, { roles: ['admin', 'curator', 'submitter'] });
