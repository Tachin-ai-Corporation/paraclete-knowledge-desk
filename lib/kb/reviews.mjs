// lib/kb/reviews.mjs: 1-Click Human Curation Cards (`kb_reviews`) and deterministic
// canon promotion executor (writes to `(default)/company_sources` and `company_precedents`
// only after explicit human 1-click confirmation and zero-PII verification).

import { randomUUID } from 'node:crypto';
import { newTraceId, recordAuditEvent } from '../desk-core/audit.mjs';
import {
  detectUnredactedPii,
  listCompanyConcepts,
  mergeNormalizationsApplied,
  normalizeCategory,
  normalizeLayer,
  normalizeObjectFieldsWithConcepts,
  retireCompanyPrecedent,
  sanitizePrecedentText,
  upsertCompanyConcept,
  upsertCompanyPrecedent,
  upsertCompanySource,
} from '../desk-core/company-knowledge.mjs';
import { wakeParacleteAgent } from '../desk-core/paraclete-wake.mjs';
import { updateSubmission } from './submissions.mjs';

export const REVIEW_ACTIONS = new Set([
  'publish_new_source',
  'publish_pulse_update',
  'publish_new_precedent',
  'publish_concept',
  'merge_precedent',
  'resolve_contradiction',
  'retire_stale',
  'reject_submission',
]);

export function isRejectRecommended(review) {
  if (!review) return false;
  if (review.actionType === 'reject_submission') return true;
  if (review.recommendedOptionId === 'opt_reject') return true;
  const rec = (review.options || []).find((o) => o.id === review.recommendedOptionId);
  return rec?.action === 'reject';
}

function defaultOptionsFor(actionType, proposal = {}) {
  switch (actionType) {
    case 'reject_submission':
      return [
        { id: 'opt_reject', label: 'Reject (Not Knowledge)', action: 'reject', payload: {} },
        { id: 'opt_approve_pulse', label: 'Override: Publish to Live Pulse', action: 'publish_pulse_update', payload: {} },
        { id: 'opt_approve_source', label: 'Override: Publish to Core Canon', action: 'publish_new_source', payload: {} },
      ];
    case 'publish_new_source':
      return [
        { id: 'opt_approve_source', label: 'Approve & Publish to Core Canon', action: 'publish_new_source', payload: {} },
        { id: 'opt_reject', label: 'Reject', action: 'reject', payload: {} },
      ];
    case 'publish_pulse_update':
      return [
        { id: 'opt_approve_pulse', label: 'Publish to Live Pulse', action: 'publish_pulse_update', payload: {} },
        { id: 'opt_promote_core', label: 'Publish Directly to Core Canon', action: 'publish_new_source', payload: {} },
        { id: 'opt_reject', label: 'Reject', action: 'reject', payload: {} },
      ];
    case 'merge_precedent':
      return [
        { id: 'opt_merge', label: 'Merge into Canonical Precedent', action: 'merge_precedent', payload: { targetPrecedentId: proposal.targetPrecedentId || '' } },
        { id: 'opt_publish_separate', label: 'Publish as New Precedent', action: 'publish_new_precedent', payload: {} },
        { id: 'opt_reject', label: 'Reject', action: 'reject', payload: {} },
      ];
    case 'resolve_contradiction':
      return [
        { id: 'opt_update_prec', label: 'Update Precedent to Match Source', action: 'update_precedent', payload: { targetPrecedentId: proposal.targetPrecedentId || '' } },
        { id: 'opt_retire_prec', label: 'Retire Conflicting Precedent', action: 'retire_precedent', payload: { targetPrecedentId: proposal.targetPrecedentId || '' } },
        { id: 'opt_keep_prec', label: 'Keep Existing Precedent', action: 'keep_precedent', payload: {} },
      ];
    case 'retire_stale':
      return [
        { id: 'opt_retire', label: 'Retire Stale Entry', action: 'retire_stale', payload: {} },
        { id: 'opt_reject', label: 'Keep Active', action: 'reject', payload: {} },
      ];
    case 'publish_concept':
      return [
        { id: 'opt_approve_concept', label: 'Approve & Save Concept Rule', action: 'publish_concept', payload: {} },
        { id: 'opt_reject', label: 'Reject', action: 'reject', payload: {} },
      ];
    case 'publish_new_precedent':
    default:
      return [
        { id: 'opt_approve', label: 'Approve & Publish Precedent', action: 'publish_new_precedent', payload: {} },
        { id: 'opt_reject', label: 'Reject', action: 'reject', payload: {} },
      ];
  }
}

const SUMMARY_REVIEW_FIELDS = [
  'id', 'submissionId', 'status', 'actionType', 'title', 'executiveSummary',
  'recommendedOptionId', 'options', 'curatorRationale', 'copilotThreadId',
  'normalizationsApplied',
  'createdAt', 'updatedAt', 'isSimulation',
  'sanitizedProposal.title', 'sanitizedProposal.category', 'sanitizedProposal.knowledgeLayer',
  'sanitizedProposal.rejectionReason', 'sanitizedProposal.driveId',
  'sanitizedProposal.canonical', 'sanitizedProposal.aliases', 'sanitizedProposal.kind',
  'sanitizedProposal.mode', 'sanitizedProposal.definition',
];

function summarizeReview(r) {
  if (!r) return r;
  const { supportingQuotes: _sq, ...rest } = r;
  if (!r.sanitizedProposal || typeof r.sanitizedProposal !== 'object') return rest;
  const {
    content: _c,
    approvedAnswer: _aa,
    fallbackPosition: _fp,
    supportingQuotes: _psq,
    ...lightProposal
  } = r.sanitizedProposal;
  return { ...rest, sanitizedProposal: lightProposal };
}

export async function listReviews(ctx, { status = '', actionType = '', limit = 50, summary = false } = {}) {
  const cap = Math.min(Math.max(Number(limit) || 50, 1), 200);
  const unfiltered = !status && !actionType;
  let rows = [];
  if (summary && unfiltered && typeof ctx.db.query === 'function') {
    const queryCap = Math.max(cap * 2, 160);
    rows = await ctx.db.query({
      collectionId: 'kb_reviews',
      orderBy: { field: 'updatedAt', direction: 'DESCENDING' },
      limit: queryCap,
      selectFields: SUMMARY_REVIEW_FIELDS,
    }).catch(() => []);
    if (rows.length === 0) {
      rows = await ctx.db.listCollection('kb_reviews', { pageSize: 300 }).catch(() => []);
    }
  } else {
    rows = await ctx.db.listCollection('kb_reviews', { pageSize: 300 }).catch(() => []);
  }
  const statusSet = status ? new Set(status.split(',').map((s) => s.trim()).filter(Boolean)) : null;
  const filtered = rows
    .filter((r) => !statusSet || statusSet.has(r.status))
    .filter((r) => !actionType || r.actionType === actionType)
    .sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')));
  const sliced = filtered.slice(0, cap);
  return { total: filtered.length, reviews: summary ? sliced.map(summarizeReview) : sliced };
}

export async function getReview(ctx, id) {
  const review = await ctx.db.read(`kb_reviews/${id}`);
  if (!review) return null;
  const submission = review.submissionId
    ? await ctx.db.read(`kb_submissions/${review.submissionId}`).catch(() => null)
    : null;
  return { review, submission };
}

export async function stageReview(ctx, payload = {}, actor = {}) {
  const nowMs = ctx.now();
  const nowIso = new Date(nowMs).toISOString();
  const actionType = REVIEW_ACTIONS.has(payload.actionType) ? payload.actionType : 'publish_new_precedent';
  const id = String(payload.id || `rev_${randomUUID().slice(0, 12)}`).replace(/[^A-Za-z0-9_-]/g, '_');

  const submission = payload.submissionId
    ? await ctx.db.read(`kb_submissions/${payload.submissionId}`).catch(() => null)
    : null;
  if (submission?.status === 'quarantine' || submission?.promptInjectionHit) {
    throw Object.assign(new Error('Cannot stage review card for a quarantined prompt-injection submission'), { status: 403, code: 'QUARANTINED' });
  }

  const rawProposal = payload.sanitizedProposal && typeof payload.sanitizedProposal === 'object'
    ? payload.sanitizedProposal
    : {};
  const baseProposal = {
    ...rawProposal,
    category: normalizeCategory(rawProposal.category || submission?.rawPayload?.category || 'general'),
    knowledgeLayer: normalizeLayer(
      rawProposal.knowledgeLayer
      || (actionType === 'publish_pulse_update' ? 'pulse' : (submission?.rawPayload?.knowledgeLayer || 'core')),
      'core',
    ),
  };
  const baseTitle = String(payload.title || submission?.rawPayload?.title || 'Curation Review').trim();
  const baseSummary = String(payload.executiveSummary || payload.summary || '').trim();

  let title = baseTitle;
  let executiveSummary = baseSummary;
  let proposal = baseProposal;
  let normalizationsApplied = null;
  if (actionType !== 'publish_concept') {
    const concepts = await listCompanyConcepts(ctx).catch(() => []);
    if (concepts.length > 0) {
      const docMeta = {
        title: baseProposal.title || baseTitle,
        category: baseProposal.category,
        subcategory: baseProposal.subcategory || submission?.rawPayload?.subcategory || '',
        kind: baseProposal.kind || '',
        tags: baseProposal.tags || [],
      };
      const headNorm = normalizeObjectFieldsWithConcepts(
        { title: baseTitle, executiveSummary: baseSummary },
        ['title', 'executiveSummary'],
        concepts,
        docMeta,
      );
      const propNorm = normalizeObjectFieldsWithConcepts(
        baseProposal,
        ['title', 'content', 'abstract', 'keyFacts', 'question', 'approvedAnswer', 'fallbackPosition'],
        concepts,
        docMeta,
      );
      title = headNorm.values.title;
      executiveSummary = headNorm.values.executiveSummary;
      proposal = propNorm.values;
      normalizationsApplied = mergeNormalizationsApplied(headNorm.normalizationsApplied, propNorm.normalizationsApplied);
    }
  }

  const options = Array.isArray(payload.options) && payload.options.length > 0
    ? payload.options
    : defaultOptionsFor(actionType, proposal);

  const review = {
    id,
    submissionId: payload.submissionId || null,
    conflictId: payload.conflictId || null,
    missionId: payload.missionId || submission?.missionId || null,
    copilotThreadId: `kb-rev-${id}`,
    actionType,
    status: 'pending',
    title,
    executiveSummary,
    sanitizedProposal: proposal,
    ...(normalizationsApplied ? { normalizationsApplied } : {}),
    piiDiff: Array.isArray(payload.piiDiff) ? payload.piiDiff : [],
    duplicateCandidates: Array.isArray(payload.duplicateCandidates) ? payload.duplicateCandidates : [],
    quoteVerification: payload.quoteVerification || { verified: true, matches: [] },
    options,
    recommendedOptionId: payload.recommendedOptionId || options[0]?.id || '',
    selectedOptionId: null,
    decidedBy: null,
    decidedAt: null,
    stagedBy: actor?.email || 'knowledge-curator',
    isSimulation: Boolean(payload.isSimulation ?? submission?.isSimulation),
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  await ctx.db.write(`kb_reviews/${id}`, review);

  if (submission) {
    const agentActions = [
      ...(submission.agentActions || []),
      {
        actorType: 'agent',
        actorEmail: actor?.email || 'knowledge-curator',
        action: `stage_review:${actionType}`,
        charsTyped: 0,
        summary: `Staged review ${id}`,
        at: nowIso,
      },
    ];
    await ctx.db.write(`kb_submissions/${submission.id}`, {
      ...submission,
      status: 'needs_curator_review',
      linkedReviewId: id,
      ...(review.missionId ? { missionId: review.missionId } : {}),
      agentActions,
      metrics: {
        humanActionCount: (submission.humanActions || []).length,
        humanCharsTyped: (submission.humanActions || []).reduce((a, b) => a + (b.charsTyped || 0), 0),
        agentActionCount: agentActions.length,
      },
      updatedAt: nowIso,
    });
  }

  await recordAuditEvent(ctx, {
    traceId: newTraceId(),
    action: 'review.staged',
    summary: `Staged 1-click ${actionType} review ${id}${submission ? ` for ${submission.submissionNumber}` : ''}`,
    actor,
    targetId: id,
    reviewId: id,
    submissionId: submission?.id || null,
    tags: [actionType],
  });

  return { review };
}

export async function updateReview(ctx, id, payload = {}, actor = {}) {
  const cur = await ctx.db.read(`kb_reviews/${id}`);
  if (!cur) return null;
  if (cur.status === 'decided' && payload.reopen !== true) {
    throw Object.assign(new Error(`Review ${id} is already decided and cannot be reopened automatically`), {
      status: 409,
      code: 'ALREADY_DECIDED',
    });
  }
  const nowIso = new Date(ctx.now()).toISOString();

  const nextProposal = {
    ...(cur.sanitizedProposal || {}),
    ...(payload.sanitizedProposal && typeof payload.sanitizedProposal === 'object' ? payload.sanitizedProposal : {}),
    ...(payload.category ? { category: normalizeCategory(payload.category) } : {}),
  };

  const updated = {
    ...cur,
    ...(payload.title ? { title: String(payload.title).trim() } : {}),
    ...(payload.executiveSummary ? { executiveSummary: String(payload.executiveSummary).trim() } : {}),
    sanitizedProposal: nextProposal,
    ...(Array.isArray(payload.piiDiff) ? { piiDiff: payload.piiDiff } : {}),
    ...(payload.quoteVerification ? { quoteVerification: payload.quoteVerification } : {}),
    ...(Array.isArray(payload.options) && payload.options.length ? { options: payload.options } : {}),
    ...(payload.recommendedOptionId ? { recommendedOptionId: payload.recommendedOptionId } : {}),
    status: payload.status || cur.status || 'pending',
    lastNote: payload.note ? String(payload.note) : cur.lastNote || '',
    updatedAt: nowIso,
  };

  await ctx.db.write(`kb_reviews/${id}`, updated);
  await recordAuditEvent(ctx, {
    traceId: newTraceId(),
    action: 'review.revised',
    summary: `Updated review ${id}${payload.note ? `: ${payload.note}` : ''}`,
    actor,
    targetId: id,
    reviewId: id,
    submissionId: cur.submissionId || null,
  });

  return { review: updated };
}

export async function decideReview(ctx, id, payload = {}, actor = {}) {
  const cur = await ctx.db.read(`kb_reviews/${id}`);
  if (!cur) return null;
  if (actor?.role !== 'admin' && actor?.role !== 'curator') {
    return { error: 'Only Knowledge Desk admins or curators may execute curation decisions', status: 403 };
  }

  const nowMs = ctx.now();
  const nowIso = new Date(nowMs).toISOString();
  const selectedOpt = payload.optionId
    ? (cur.options || []).find((o) => o.id === payload.optionId) || null
    : null;
  const inferredOptAction = (selectedOpt && !selectedOpt.action)
    ? (selectedOpt.id === 'opt_reject' ? 'reject' : (cur.actionType && cur.actionType !== 'reject_submission' ? cur.actionType : ''))
    : '';
  const rawAction = String(payload.decision || selectedOpt?.action || inferredOptAction || '').trim();
  const actionAliases = {
    approve: cur.actionType,
    approve_publish: cur.actionType,
    publish: cur.actionType,
    merge: 'merge_precedent',
    update: 'update_precedent',
    retire: 'retire_precedent',
    keep: 'keep_precedent',
  };
  const action = actionAliases[rawAction] || rawAction;
  if (!action) {
    return { error: 'Provide a valid optionId or decision action', status: 400 };
  }

  const proposal = cur.sanitizedProposal || {};
  const hasStr = (v) => typeof v === 'string' && v.trim().length > 0;
  const effectiveProposal = {
    ...proposal,
    ...(hasStr(payload.category) ? { category: normalizeCategory(payload.category) } : {}),
    ...(hasStr(payload.knowledgeLayer) ? { knowledgeLayer: normalizeLayer(payload.knowledgeLayer, 'core') } : {}),
    ...(hasStr(payload.title) ? { title: payload.title.trim() } : {}),
    ...(hasStr(payload.abstract) ? { abstract: payload.abstract.trim() } : {}),
    ...(typeof payload.content === 'string' && payload.content.trim().length > 0 ? { content: payload.content.trim() } : {}),
    ...(hasStr(payload.question) ? { question: payload.question.trim() } : {}),
    ...(hasStr(payload.approvedAnswer) ? { approvedAnswer: payload.approvedAnswer.trim() } : {}),
    ...(typeof payload.fallbackPosition === 'string' && hasStr(payload.fallbackPosition) ? { fallbackPosition: payload.fallbackPosition.trim() } : {}),
  };
  const effectiveTitle = hasStr(payload.title) ? payload.title.trim() : cur.title;
  const sub = cur.submissionId ? await ctx.db.read(`kb_submissions/${cur.submissionId}`).catch(() => null) : null;
  const redactTerms = [
    ...(Array.isArray(effectiveProposal.redactTerms) ? effectiveProposal.redactTerms : []),
    ...(Array.isArray(sub?.rawPayload?.redactTerms) ? sub.rawPayload.redactTerms : []),
  ];

  const overrideChars = [payload.title, payload.abstract, payload.content, payload.question, payload.approvedAnswer, payload.fallbackPosition]
    .reduce((sum, s) => sum + (typeof s === 'string' ? s.trim().length : 0), 0);
  const commentChars = String(payload.comment || payload.note || '').trim().length + overrideChars;
  let publishedSource = null;
  let publishedPrecedent = null;
  let publishedConcept = null;
  let nextSubmissionStatus = sub?.status || null;
  let nextReviewStatus = 'decided';

  if (action === 'request_revision') {
    nextReviewStatus = 'revision_requested';
    const note = String(payload.note || payload.comment || 'Please revise and re-verify this card.').trim();
    const updatedRev = {
      ...cur,
      status: nextReviewStatus,
      lastNote: note,
      updatedAt: nowIso,
    };
    await ctx.db.write(`kb_reviews/${id}`, updatedRev);
    await wakeParacleteAgent(ctx, {
      eventKey: `rev_req_${id}_${nowMs}`,
      title: `Revision requested on review ${id}`,
      entityId: id,
      portalPath: `/reviews/${id}`,
      summaryLine: `${actor.email}: ${note}`,
      instruction: `Human reviewer requested changes on review ${id} (submission ${cur.submissionId || 'none'}): ${note}. Inspect with kb-desk-stage get ${id}, verify changes with kb-check-pii / kb-verify-quotes, and update via kb-desk-stage update ${id}.`,
      meta: { review_id: id, submission_id: cur.submissionId || '', copilot_thread_id: cur.copilotThreadId, isSimulation: cur.isSimulation },
    }).catch(() => {});

    await recordAuditEvent(ctx, {
      traceId: newTraceId(),
      action: 'review.revision_requested',
      summary: `Revision requested on ${id}: ${note}`,
      actor,
      targetId: id,
      reviewId: id,
      submissionId: cur.submissionId || null,
    });
    return { ok: true, review: updatedRev };
  }

  if (action === 'publish_new_source' || action === 'publish_pulse_update') {
    const srcTitle = String(effectiveProposal.title || sub?.rawPayload?.title || effectiveTitle || '').trim();
    const srcContent = String(effectiveProposal.content || sub?.rawPayload?.contentPreview || '').trim();
    const resolvedDriveId = String(effectiveProposal.driveId || sub?.rawPayload?.driveId || '').trim();
    let resolvedDriveModifiedTime = String(effectiveProposal.driveModifiedTime || sub?.rawPayload?.driveModifiedTime || '').trim();
    const resolvedDriveContentSha256 = String(effectiveProposal.driveContentSha256 || sub?.rawPayload?.driveContentSha256 || '').trim();
    if (resolvedDriveId && !resolvedDriveModifiedTime && ctx.workspace?.getDriveFileMeta) {
      const wsDoc = await ctx.defaultDb.read('config/workspace_account').catch(() => null);
      const mailbox = String(wsDoc?.account || sub?.rawPayload?.ownerEmail || '').trim();
      if (mailbox) {
        const meta = await ctx.workspace.getDriveFileMeta(mailbox, resolvedDriveId).catch(() => null);
        if (meta?.modifiedTime) resolvedDriveModifiedTime = String(meta.modifiedTime);
      }
    }
    const targetLayer = hasStr(payload.knowledgeLayer)
      ? normalizeLayer(payload.knowledgeLayer, 'core')
      : (action === 'publish_pulse_update' ? 'pulse' : normalizeLayer(effectiveProposal.knowledgeLayer || sub?.rawPayload?.knowledgeLayer, 'core'));
    publishedSource = await upsertCompanySource(ctx, {
      ...(effectiveProposal.sourceId ? { id: effectiveProposal.sourceId } : {}),
      kind: effectiveProposal.kind || (resolvedDriveId ? 'drive_doc' : (sub?.originApp === 'agent_feeder' ? 'agent_signal' : 'manual_doc')),
      knowledgeLayer: targetLayer,
      title: srcTitle,
      category: normalizeCategory(effectiveProposal.category || 'general'),
      subcategory: effectiveProposal.subcategory || sub?.rawPayload?.subcategory || '',
      driveId: resolvedDriveId,
      driveModifiedTime: resolvedDriveModifiedTime,
      driveContentSha256: resolvedDriveContentSha256,
      webViewLink: effectiveProposal.webViewLink || sub?.rawPayload?.webViewLink || '',
      ownerEmail: effectiveProposal.ownerEmail || sub?.rawPayload?.ownerEmail || '',
      departmentOwner: effectiveProposal.departmentOwner || sub?.rawPayload?.departmentOwner || '',
      originType: sub?.originApp || 'curator',
      originAgent: effectiveProposal.originAgent || sub?.rawPayload?.originAgent || '',
      feederId: effectiveProposal.feederId || sub?.rawPayload?.feederId || '',
      attachments: sub?.rawPayload?.attachments || [],
      gcsObjects: sub?.rawPayload?.gcsObjects || [],
      freshnessDays: effectiveProposal.freshnessDays || (targetLayer === 'pulse' ? 30 : 90),
      tags: effectiveProposal.tags || [],
      ...(effectiveProposal.abstract ? { abstract: effectiveProposal.abstract } : {}),
      ...(Array.isArray(effectiveProposal.keyFacts) ? { keyFacts: effectiveProposal.keyFacts } : {}),
      content: srcContent,
      syncedBy: actor.email || 'curator',
      verifiedAt: nowIso,
      ...(cur.normalizationsApplied ? { priorNormalizationsApplied: cur.normalizationsApplied } : {}),
      isSimulation: Boolean(cur.isSimulation),
    });
    effectiveProposal.knowledgeLayer = targetLayer;
    nextSubmissionStatus = 'approved';
  } else if (action === 'publish_new_precedent' || action === 'merge_precedent' || action === 'update_precedent') {
    const rawQ = String(effectiveProposal.question || sub?.rawPayload?.question || effectiveTitle || '').trim();
    const rawA = String(effectiveProposal.approvedAnswer || sub?.rawPayload?.approvedAnswer || '').trim();
    const rawF = String(effectiveProposal.fallbackPosition || sub?.rawPayload?.fallbackPosition || '').trim();
    const cleanQ = sanitizePrecedentText(rawQ, { redactTerms });
    const cleanA = sanitizePrecedentText(rawA, { redactTerms });
    const cleanF = sanitizePrecedentText(rawF, { redactTerms });

    const piiCheck = detectUnredactedPii(`${cleanQ}\n${cleanA}\n${cleanF}`);
    if (piiCheck.hasPii) {
      return { error: `Blocked canon write: unredacted PII detected (${piiCheck.emails.join(', ')})`, code: 'PII_LEAK_BLOCKED', status: 422 };
    }

    const targetId = payload.targetPrecedentId
      || selectedOpt?.payload?.targetPrecedentId
      || effectiveProposal.targetPrecedentId
      || cur.duplicateCandidates?.[0]?.precedentId
      || '';
    const existingTarget = (action === 'merge_precedent' || action === 'update_precedent') && targetId
      ? await ctx.defaultDb.read(`company_precedents/${targetId}`).catch(() => null)
      : null;

    publishedPrecedent = await upsertCompanyPrecedent(ctx, {
      ...(existingTarget ? { id: existingTarget.id } : {}),
      category: normalizeCategory(effectiveProposal.category || existingTarget?.category || 'general'),
      topic: effectiveProposal.topic || existingTarget?.topic || '',
      question: existingTarget && action === 'merge_precedent' ? existingTarget.question : cleanQ,
      approvedAnswer: cleanA || existingTarget?.approvedAnswer || '',
      fallbackPosition: cleanF || existingTarget?.fallbackPosition || '',
      sourceDocIds: [...(existingTarget?.sourceDocIds || []), ...(effectiveProposal.sourceDocIds || sub?.rawPayload?.sourceDocIds || [])],
      supportingQuotes: effectiveProposal.supportingQuotes || sub?.rawPayload?.supportingQuotes || [],
      sourceOrigin: 'curator_approved',
      sourceRef: sub?.sourceMatterRef || effectiveProposal.sourceRef || id,
      approvedBy: actor.email || 'curator',
      verifiedAt: nowIso,
      tags: [...(existingTarget?.tags || []), ...(effectiveProposal.tags || [])],
      ...(cur.normalizationsApplied ? { priorNormalizationsApplied: cur.normalizationsApplied } : {}),
      isSimulation: Boolean(cur.isSimulation),
    });

    nextSubmissionStatus = action === 'merge_precedent' ? 'merged' : 'approved';
  } else if (action === 'publish_concept') {
    publishedConcept = await upsertCompanyConcept(ctx, {
      ...(effectiveProposal.conceptId ? { id: effectiveProposal.conceptId } : {}),
      canonical: effectiveProposal.canonical || payload.canonical || effectiveTitle,
      aliases: effectiveProposal.aliases ?? payload.aliases ?? [],
      kind: effectiveProposal.kind || payload.kind || 'term',
      mode: payload.mode || selectedOpt?.payload?.mode || effectiveProposal.mode || 'auto_normalize',
      caseSensitive: effectiveProposal.caseSensitive ?? payload.caseSensitive ?? false,
      definition: effectiveProposal.definition || payload.definition || cur.executiveSummary || '',
      category: effectiveProposal.category || 'general',
      protect: effectiveProposal.protect || payload.protect,
      notes: effectiveProposal.notes || payload.notes || '',
      isSimulation: Boolean(cur.isSimulation),
    }, actor);
    nextSubmissionStatus = 'approved';
  } else if (action === 'retire_precedent' || action === 'retire_stale') {
    const targetId = payload.targetPrecedentId || selectedOpt?.payload?.targetPrecedentId || proposal.targetPrecedentId || '';
    if (targetId) {
      publishedPrecedent = await retireCompanyPrecedent(ctx, targetId, {
        reason: payload.comment || cur.executiveSummary || 'Retired via Knowledge Desk 1-click curation',
      });
    }
    nextSubmissionStatus = 'approved';
  } else if (action === 'keep_precedent') {
    nextSubmissionStatus = 'approved';
  } else if (action === 'reject') {
    nextSubmissionStatus = 'rejected';
  } else {
    return { error: `Unsupported decision action '${action}'`, status: 400 };
  }

  if (cur.conflictId) {
    const conf = await ctx.db.read(`kb_contradictions/${cur.conflictId}`).catch(() => null);
    if (conf) {
      await ctx.db.write(`kb_contradictions/${conf.id}`, {
        ...conf,
        status: action === 'reject' ? 'dismissed' : 'resolved',
        resolvedBy: actor.email || 'curator',
        resolvedAt: nowIso,
        updatedAt: nowIso,
      });
    }
  }

  const updatedRev = {
    ...cur,
    title: effectiveTitle,
    sanitizedProposal: effectiveProposal,
    status: nextReviewStatus,
    selectedOptionId: selectedOpt?.id || payload.optionId || action,
    decidedBy: actor.email || 'curator',
    decidedAt: nowIso,
    updatedAt: nowIso,
  };
  await ctx.db.write(`kb_reviews/${id}`, updatedRev);

  if (sub) {
    const humanActions = [
      ...(sub.humanActions || []),
      {
        actorType: 'human',
        actorEmail: actor.email || 'curator',
        action: `decision:${action}`,
        charsTyped: commentChars,
        summary: `Executed ${action} on review ${id}`,
        at: nowIso,
      },
    ];
    await ctx.db.write(`kb_submissions/${sub.id}`, {
      ...sub,
      status: nextSubmissionStatus || sub.status,
      humanActions,
      metrics: {
        humanActionCount: humanActions.length,
        humanCharsTyped: humanActions.reduce((a, b) => a + (b.charsTyped || 0), 0),
        agentActionCount: (sub.agentActions || []).length,
      },
      updatedAt: nowIso,
    });
  }

  await recordAuditEvent(ctx, {
    traceId: newTraceId(),
    action: `review.decided.${action}`,
    summary: `Executed ${action} on review ${id}${publishedPrecedent ? ` -> precedent ${publishedPrecedent.id}` : ''}${publishedSource ? ` -> source ${publishedSource.id}` : ''}${publishedConcept ? ` -> concept ${publishedConcept.id} (${publishedConcept.canonical})` : ''}`,
    actor,
    targetId: id,
    reviewId: id,
    submissionId: sub?.id || null,
    conflictId: cur.conflictId || null,
    sourceId: publishedSource?.id || null,
    precedentId: publishedPrecedent?.id || null,
  });

  return {
    ok: true,
    review: updatedRev,
    ...(publishedSource ? { source: publishedSource } : {}),
    ...(publishedPrecedent ? { precedent: publishedPrecedent } : {}),
    ...(publishedConcept ? { concept: publishedConcept } : {}),
  };
}

export async function bulkRejectItems(ctx, { submissionIds = [], reviewIds = [], rejectAllRecommended = false, reason = '' } = {}, actor = {}) {
  if (actor?.role !== 'admin' && actor?.role !== 'curator') {
    throw Object.assign(new Error('Only Knowledge Desk admins or curators may bulk reject items'), { status: 403 });
  }
  const cleanReason = String(reason || 'Bulk rejected from Inbox').trim();
  const targetReviewIds = new Set((reviewIds || []).map((x) => String(x || '').trim()).filter(Boolean));
  const targetSubIds = new Set((submissionIds || []).map((x) => String(x || '').trim()).filter(Boolean));

  const allReviews = (rejectAllRecommended || targetSubIds.size > 0)
    ? await ctx.db.listCollection('kb_reviews', { pageSize: 300 }).catch(() => [])
    : [];

  if (rejectAllRecommended) {
    for (const r of allReviews) {
      if (r.status === 'pending' && isRejectRecommended(r)) targetReviewIds.add(r.id);
    }
  }

  const subLinkedReviews = new Map();
  for (const r of allReviews) {
    if (r.submissionId && r.status !== 'decided') subLinkedReviews.set(r.submissionId, r.id);
  }
  for (const subId of targetSubIds) {
    const revId = subLinkedReviews.get(subId);
    if (revId) targetReviewIds.add(revId);
  }

  let rejectedReviewsCount = 0;
  let rejectedSubmissionsCount = 0;
  const handledSubIds = new Set();
  const rejectedIds = [];

  for (const revId of targetReviewIds) {
    const curRev = await ctx.db.read(`kb_reviews/${revId}`).catch(() => null);
    if (!curRev || curRev.status === 'decided') continue;
    const res = await decideReview(ctx, revId, { decision: 'reject', comment: cleanReason }, actor);
    if (res?.ok) {
      rejectedReviewsCount += 1;
      rejectedIds.push(revId);
      if (curRev.submissionId) handledSubIds.add(curRev.submissionId);
    }
  }

  for (const subId of targetSubIds) {
    if (handledSubIds.has(subId)) continue;
    const curSub = await ctx.db.read(`kb_submissions/${subId}`).catch(() => null);
    if (!curSub || curSub.status === 'rejected' || curSub.status === 'approved' || curSub.status === 'merged') continue;
    if (curSub.linkedReviewId) {
      const rev = await ctx.db.read(`kb_reviews/${curSub.linkedReviewId}`).catch(() => null);
      if (rev && rev.status !== 'decided') {
        const res = await decideReview(ctx, rev.id, { decision: 'reject', comment: cleanReason }, actor);
        if (res?.ok) {
          rejectedReviewsCount += 1;
          rejectedIds.push(rev.id);
          continue;
        }
      }
    }
    const updated = await updateSubmission(ctx, subId, { status: 'rejected', reason: cleanReason }, actor);
    if (updated) {
      rejectedSubmissionsCount += 1;
      rejectedIds.push(subId);
    }
  }

  const totalRejected = rejectedReviewsCount + rejectedSubmissionsCount;
  if (totalRejected > 0) {
    await recordAuditEvent(ctx, {
      traceId: newTraceId(),
      action: 'inbox.bulk_rejected',
      summary: `Bulk rejected ${totalRejected} item(s) (${rejectedReviewsCount} review(s), ${rejectedSubmissionsCount} submission(s)): ${cleanReason}`,
      actor,
      tags: ['BULK_REJECT', 'TRIAGE'],
      meta: { rejectedIds, reason: cleanReason },
    });
  }

  return {
    ok: true,
    rejectedReviewsCount,
    rejectedSubmissionsCount,
    totalRejected,
    rejectedIds,
  };
}

export async function bulkApproveItems(ctx, {
  submissionIds = [],
  reviewIds = [],
  approveAllRecommended = false,
  overridesByReviewId = {},
  comment = '',
} = {}, actor = {}) {
  if (actor?.role !== 'admin' && actor?.role !== 'curator') {
    throw Object.assign(new Error('Only Knowledge Desk admins or curators may bulk approve items'), { status: 403 });
  }
  const cleanComment = String(comment || '').trim();
  const targetReviewIds = new Set((reviewIds || []).map((x) => String(x || '').trim()).filter(Boolean));
  const targetSubIds = new Set((submissionIds || []).map((x) => String(x || '').trim()).filter(Boolean));
  const overrides = overridesByReviewId && typeof overridesByReviewId === 'object' ? overridesByReviewId : {};

  const allReviews = (approveAllRecommended || targetSubIds.size > 0)
    ? await ctx.db.listCollection('kb_reviews', { pageSize: 300 }).catch(() => [])
    : [];

  if (approveAllRecommended) {
    for (const r of allReviews) {
      if (r.status === 'pending' && !isRejectRecommended(r)) targetReviewIds.add(r.id);
    }
  }

  const subLinkedReviews = new Map();
  for (const r of allReviews) {
    if (r.submissionId && r.status !== 'decided') subLinkedReviews.set(r.submissionId, r.id);
  }

  const skipped = [];
  const failed = [];
  const approvedIds = [];
  const processedReviewIds = new Set();

  for (const subId of targetSubIds) {
    const curSub = await ctx.db.read(`kb_submissions/${subId}`).catch(() => null);
    if (!curSub) {
      skipped.push({ id: subId, reason: 'not_found' });
      continue;
    }
    if (curSub.status === 'quarantine' || curSub.promptInjectionHit) {
      skipped.push({ id: subId, reason: 'quarantined' });
      continue;
    }
    const revId = subLinkedReviews.get(subId) || curSub.linkedReviewId || '';
    if (!revId) {
      skipped.push({ id: subId, reason: 'no_pending_review' });
      continue;
    }
    targetReviewIds.add(revId);
  }

  for (const revId of targetReviewIds) {
    if (processedReviewIds.has(revId)) continue;
    processedReviewIds.add(revId);
    const curRev = await ctx.db.read(`kb_reviews/${revId}`).catch(() => null);
    if (!curRev || curRev.status === 'decided') continue;
    if (isRejectRecommended(curRev)) {
      skipped.push({ id: revId, reason: 'curator_recommended_reject' });
      continue;
    }
    if (curRev.submissionId) {
      const sub = await ctx.db.read(`kb_submissions/${curRev.submissionId}`).catch(() => null);
      if (sub && (sub.status === 'quarantine' || sub.promptInjectionHit)) {
        skipped.push({ id: revId, reason: 'quarantined' });
        continue;
      }
    }
    const ov = overrides[revId] && typeof overrides[revId] === 'object' ? overrides[revId] : {};
    const decisionPayload = {
      ...(curRev.recommendedOptionId ? { optionId: curRev.recommendedOptionId } : { decision: curRev.actionType }),
      ...(ov.category ? { category: ov.category } : {}),
      ...(ov.knowledgeLayer ? { knowledgeLayer: ov.knowledgeLayer } : {}),
      ...(cleanComment ? { comment: cleanComment } : {}),
    };
    const res = await decideReview(ctx, revId, decisionPayload, actor);
    if (res?.ok) {
      approvedIds.push(revId);
    } else {
      failed.push({ id: revId, error: res?.error || 'Failed to approve', code: res?.code || '' });
    }
  }

  if (approvedIds.length > 0) {
    await recordAuditEvent(ctx, {
      traceId: newTraceId(),
      action: 'inbox.bulk_approved',
      summary: `Bulk approved ${approvedIds.length} review(s)${skipped.length ? `, skipped ${skipped.length}` : ''}${failed.length ? `, failed ${failed.length}` : ''}`,
      actor,
      tags: ['BULK_APPROVE', 'TRIAGE'],
      meta: { approvedIds, skippedCount: skipped.length, failedCount: failed.length },
    });
  }

  return {
    ok: true,
    totalApproved: approvedIds.length,
    approvedIds,
    skippedCount: skipped.length,
    skipped,
    failedCount: failed.length,
    failed,
  };
}
