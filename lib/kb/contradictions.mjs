// lib/kb/contradictions.mjs: Source-to-precedent drift & contradiction tracking (`kb_contradictions`)
// with optional linked 1-click `resolve_contradiction` review staging.

import { randomUUID } from 'node:crypto';
import { newTraceId, recordAuditEvent } from '../desk-core/audit.mjs';
import { stageReview } from './reviews.mjs';

export const CONFLICT_STATUSES = new Set(['open', 'resolved', 'dismissed']);

export async function listContradictions(ctx, { status = '', limit = 50 } = {}) {
  const rows = await ctx.db.listCollection('kb_contradictions', { pageSize: 300 }).catch(() => []);
  const statusSet = status ? new Set(status.split(',').map((s) => s.trim()).filter(Boolean)) : null;
  const filtered = rows
    .filter((r) => !statusSet || statusSet.has(r.status))
    .sort((a, b) => String(b.detectedAt || b.createdAt || '').localeCompare(String(a.detectedAt || a.createdAt || '')));
  const cap = Math.min(Math.max(Number(limit) || 50, 1), 200);
  return { total: filtered.length, conflicts: filtered.slice(0, cap) };
}

export async function reportContradiction(ctx, payload = {}, actor = {}) {
  const nowIso = new Date(ctx.now()).toISOString();
  const id = String(payload.id || `conf_${randomUUID().slice(0, 12)}`).replace(/[^A-Za-z0-9_-]/g, '_');
  const conflict = {
    id,
    sourceId: String(payload.sourceId || ''),
    sourceTitle: String(payload.sourceTitle || ''),
    precedentId: String(payload.precedentId || ''),
    precedentQuestion: String(payload.precedentQuestion || ''),
    severity: ['high', 'medium', 'low'].includes(payload.severity) ? payload.severity : 'medium',
    sourceClaim: String(payload.sourceClaim || ''),
    precedentClaim: String(payload.precedentClaim || ''),
    explanation: String(payload.explanation || ''),
    recommendedResolution: ['update_precedent', 'retire_precedent', 'keep_precedent'].includes(payload.recommendedResolution)
      ? payload.recommendedResolution
      : 'update_precedent',
    status: 'open',
    reviewId: payload.reviewId || null,
    copilotThreadId: `kb-conf-${id}`,
    detectedByMissionId: payload.detectedByMissionId || null,
    detectedAt: nowIso,
    resolvedBy: null,
    resolvedAt: null,
    isSimulation: Boolean(payload.isSimulation),
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  await ctx.db.write(`kb_contradictions/${id}`, conflict);

  let stagedReview = null;
  if (payload.stageReview) {
    const res = await stageReview(ctx, {
      conflictId: id,
      submissionId: payload.submissionId || null,
      missionId: payload.detectedByMissionId || null,
      actionType: 'resolve_contradiction',
      title: `Resolve Drift: ${conflict.sourceTitle || conflict.sourceId} vs ${conflict.precedentQuestion || conflict.precedentId}`,
      executiveSummary: conflict.explanation || `Source claims "${conflict.sourceClaim}" while precedent claims "${conflict.precedentClaim}".`,
      sanitizedProposal: {
        targetPrecedentId: conflict.precedentId,
        question: conflict.precedentQuestion,
        approvedAnswer: payload.proposedAnswer || conflict.sourceClaim,
        sourceDocIds: conflict.sourceId ? [conflict.sourceId] : [],
        category: payload.category || 'security',
      },
      isSimulation: conflict.isSimulation,
    }, actor);
    stagedReview = res.review;
    conflict.reviewId = stagedReview.id;
    await ctx.db.write(`kb_contradictions/${id}`, conflict);
  }

  await recordAuditEvent(ctx, {
    traceId: newTraceId(),
    action: 'contradiction.reported',
    summary: `Flagged ${conflict.severity} contradiction ${id}: ${conflict.sourceTitle} vs ${conflict.precedentQuestion}`,
    actor,
    targetId: id,
    conflictId: id,
    sourceId: conflict.sourceId || null,
    precedentId: conflict.precedentId || null,
    reviewId: stagedReview?.id || null,
  });

  return { conflict, ...(stagedReview ? { review: stagedReview } : {}) };
}

export async function resolveContradiction(ctx, id, payload = {}, actor = {}) {
  const cur = await ctx.db.read(`kb_contradictions/${id}`);
  if (!cur) return null;
  const nowIso = new Date(ctx.now()).toISOString();
  const nextStatus = payload.resolution === 'dismissed' ? 'dismissed' : 'resolved';
  const updated = {
    ...cur,
    status: nextStatus,
    resolution: payload.resolution || cur.recommendedResolution,
    resolutionNote: String(payload.note || ''),
    resolvedBy: actor?.email || 'curator',
    resolvedAt: nowIso,
    updatedAt: nowIso,
  };
  await ctx.db.write(`kb_contradictions/${id}`, updated);
  await recordAuditEvent(ctx, {
    traceId: newTraceId(),
    action: `contradiction.${nextStatus}`,
    summary: `Contradiction ${id} -> ${nextStatus} (${updated.resolution})`,
    actor,
    targetId: id,
    conflictId: id,
    sourceId: cur.sourceId || null,
    precedentId: cur.precedentId || null,
  });
  return { conflict: updated };
}
