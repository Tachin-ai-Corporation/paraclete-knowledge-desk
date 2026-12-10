// lib/kb/chases.mjs: Stale-source owner confirmation chase registry (`kb_owner_chases`).
// Updates `(default)/company_sources/{sourceId}.verifiedAt` when an owner confirms currency.

import { randomUUID } from 'node:crypto';
import { newTraceId, recordAuditEvent } from '../desk-core/audit.mjs';

export const CHASE_STATUSES = new Set(['pending_reply', 'confirmed_current', 'updated_doc', 'archived']);

export async function listChases(ctx, { status = '', sourceId = '', limit = 50 } = {}) {
  const rows = await ctx.db.listCollection('kb_owner_chases', { pageSize: 300 }).catch(() => []);
  const filtered = rows
    .filter((r) => !status || r.status === status)
    .filter((r) => !sourceId || r.sourceId === sourceId)
    .sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')));
  const cap = Math.min(Math.max(Number(limit) || 50, 1), 200);
  return { total: filtered.length, chases: filtered.slice(0, cap) };
}

export async function upsertChase(ctx, payload = {}, actor = {}) {
  const nowIso = new Date(ctx.now()).toISOString();
  const id = String(payload.id || `chase_${randomUUID().slice(0, 12)}`).replace(/[^A-Za-z0-9_-]/g, '_');
  const cur = await ctx.db.read(`kb_owner_chases/${id}`).catch(() => null);
  const status = CHASE_STATUSES.has(payload.status) ? payload.status : (cur?.status || 'pending_reply');

  const record = {
    id,
    sourceId: String(payload.sourceId ?? cur?.sourceId ?? ''),
    sourceTitle: String(payload.sourceTitle ?? cur?.sourceTitle ?? ''),
    ownerEmail: String(payload.ownerEmail ?? cur?.ownerEmail ?? '').toLowerCase(),
    channel: String(payload.channel ?? cur?.channel ?? 'gchat'),
    threadId: String(payload.threadId ?? cur?.threadId ?? ''),
    status,
    note: String(payload.note ?? cur?.note ?? ''),
    isSimulation: Boolean(payload.isSimulation ?? cur?.isSimulation),
    createdAt: cur?.createdAt || nowIso,
    updatedAt: nowIso,
  };

  await ctx.db.write(`kb_owner_chases/${id}`, record);

  if (status === 'confirmed_current' && record.sourceId) {
    const src = await ctx.defaultDb.read(`company_sources/${record.sourceId}`).catch(() => null);
    if (src) {
      await ctx.defaultDb.write(`company_sources/${record.sourceId}`, {
        ...src,
        verifiedAt: nowIso,
        updatedAt: nowIso,
      });
    }
  }

  await recordAuditEvent(ctx, {
    traceId: newTraceId(),
    action: `chase.${status}`,
    summary: `Owner chase ${id} (${record.sourceId} -> ${record.ownerEmail}) set to ${status}`,
    actor,
    targetId: id,
    sourceId: record.sourceId || null,
  });

  return { chase: record };
}
