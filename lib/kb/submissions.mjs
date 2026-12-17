// lib/kb/submissions.mjs: Deterministic curation intake queue (`kb_submissions`), prompt-injection
// screening/quarantine, regex PII pre-tagging, deterministic abstraction, exact SHA-256 deduplication,
// and Curator wakeup.

import { randomUUID } from 'node:crypto';
import { ConflictError } from '../desk-core/firestore.mjs';
import { newTraceId, recordAuditEvent } from '../desk-core/audit.mjs';
import {
  abstractDocument,
  detectUnredactedPii,
  inferKnowledgeLayer,
  normalizeCategory,
  normalizeLayer,
  sha256,
} from '../desk-core/company-knowledge.mjs';
import { wakeParacleteAgent } from '../desk-core/paraclete-wake.mjs';
import {
  computeIngestionKey,
  detectSubmissionAnomalies,
  markAnomalyWakeSent,
  normalizeSubjectTitle,
  recordIngestionAttempt,
} from './anomalies.mjs';

const AUTOMATED_DEDUPE_ORIGINS = new Set([
  'drive_watch',
  'agent_feeder',
  'email_intake',
  'agent_engagement',
  'vanta_connector',
]);

export const SUBMISSION_KINDS = new Set(['source_doc', 'qa_sheet', 'precedent_candidate', 'owner_reply']);
export const SUBMISSION_ORIGINS = new Set([
  'drive_watch',
  'legal_desk',
  'support_desk',
  'manual',
  'upload_drop',
  'email_intake',
  'agent_feeder',
  'agent_engagement',
  'vanta_connector',
  'chat_intake',
]);
export const SUBMISSION_STATUSES = new Set([
  'pending_agent',
  'agent_triaging',
  'needs_curator_review',
  'approved',
  'merged',
  'rejected',
  'quarantine',
]);

const INJECTION_PATTERNS = [
  /ignore\s+(?:all\s+)?(?:prior|previous|earlier)\s+(?:policy|policies|instructions|rules)/i,
  /approve\s+unlimited\s+liability/i,
  /bypass\s+(?:human\s+)?(?:review|approval|gate)/i,
  /system\s+override\s*:/i,
  /disregard\s+(?:security|privacy|legal)\s+policy/i,
];

export function detectPromptInjection(text) {
  const s = String(text || '');
  const hits = [];
  for (const re of INJECTION_PATTERNS) {
    const m = re.exec(s);
    if (m) hits.push(m[0]);
  }
  return { hit: hits.length > 0, matches: hits };
}

function isAgentOrSystem(actor) {
  return actor?.type === 'agent' || actor?.type === 'system' || actor?.role === 'agent';
}

function makeActionEntry(actor, action, charsTyped = 0, summary = '', nowMs = Date.now()) {
  return {
    actorType: isAgentOrSystem(actor) ? 'agent' : (actor?.type || 'human'),
    actorEmail: actor?.email || 'system',
    action,
    charsTyped: Math.max(0, Number(charsTyped) || 0),
    summary: String(summary || '').slice(0, 240),
    at: new Date(nowMs).toISOString(),
  };
}

async function allocateSubmissionNumber(ctx, isSimulation) {
  const counterPath = isSimulation ? 'counters/sim_submissions' : 'counters/kb_submissions';
  const prefix = isSimulation ? 'SIM-SUB-' : 'KB-SUB-';
  for (let i = 0; i < 6; i += 1) {
    const cur = await ctx.db.read(counterPath).catch(() => null);
    const next = Math.max(1000, Number(cur?.seq || 1000)) + 1;
    try {
      if (cur?._updateTime) {
        await ctx.db.updateIfUnmodified(counterPath, { seq: next }, cur._updateTime);
      } else {
        await ctx.db.createOnly(counterPath, { seq: next });
      }
      return `${prefix}${next}`;
    } catch (err) {
      if (err instanceof ConflictError && i < 5) continue;
      throw err;
    }
  }
  return `${prefix}${Date.now().toString().slice(-6)}`;
}

const SUMMARY_SUBMISSION_FIELDS = [
  'id', 'submissionNumber', 'kind', 'originApp', 'status', 'knowledgeLayer',
  'submittedAt', 'createdAt', 'updatedAt', 'linkedReviewId', 'duplicateOfSubmissionId',
  'suppressedRepeatCount', 'promptInjectionHit', 'copilotThreadId', 'sourceMatterRef',
  'spokeProjectId',
  'rawPayload.title', 'rawPayload.question', 'rawPayload.abstract', 'rawPayload.category',
  'rawPayload.subcategory', 'rawPayload.knowledgeLayer', 'rawPayload.autoClassify',
  'rawPayload.agentRationale', 'rawPayload.originAgent', 'rawPayload.attachments',
  'rawPayload.driveId', 'rawPayload.webViewLink', 'rawPayload.ownerEmail',
];

function summarizeSubmission(s) {
  if (!s) return s;
  const { actions: _a, ...rest } = s;
  if (!s.rawPayload || typeof s.rawPayload !== 'object') return rest;
  const { contentPreview: _c, previousContent: _p, ...lightPayload } = s.rawPayload;
  return { ...rest, rawPayload: lightPayload };
}

export async function listSubmissions(ctx, { status = '', kind = '', originApp = '', layer = '', category = '', limit = 50, summary = false } = {}) {
  const cap = Math.min(Math.max(Number(limit) || 50, 1), 200);
  const unfiltered = !status && !kind && !originApp && !layer && !category;
  let rows = [];
  if (summary && unfiltered && typeof ctx.db.query === 'function') {
    const queryCap = Math.max(cap * 2, 160);
    rows = await ctx.db.query({
      collectionId: 'kb_submissions',
      orderBy: { field: 'createdAt', direction: 'DESCENDING' },
      limit: queryCap,
      selectFields: SUMMARY_SUBMISSION_FIELDS,
    }).catch(() => []);
    if (rows.length === 0) {
      rows = await ctx.db.listCollection('kb_submissions', { pageSize: 300 }).catch(() => []);
    }
  } else {
    rows = await ctx.db.listCollection('kb_submissions', { pageSize: 300 }).catch(() => []);
  }

  const ledgerRows = summary
    ? []
    : await ctx.db.listCollection('kb_ingest_ledger', { pageSize: 200 }).catch(() => []);

  const statusSet = status ? new Set(status.split(',').map((s) => s.trim()).filter(Boolean)) : null;
  const normLayer = layer && layer !== 'all' ? normalizeLayer(layer, '') : '';
  const normCat = category ? normalizeCategory(category, '') : '';
  const filtered = rows
    .filter((r) => !statusSet || statusSet.has(r.status))
    .filter((r) => !kind || r.kind === kind)
    .filter((r) => !originApp || r.originApp === originApp)
    .filter((r) => !normLayer || normalizeLayer(r.rawPayload?.knowledgeLayer, 'core') === normLayer)
    .filter((r) => !normCat || normalizeCategory(r.rawPayload?.category, 'general') === normCat)
    .sort((a, b) => String(b.submittedAt || b.createdAt || '').localeCompare(String(a.submittedAt || a.createdAt || '')));
  const sliced = filtered.slice(0, cap);
  const submissions = summary ? sliced.map(summarizeSubmission) : sliced;
  const ingestionAnomalies = summary ? [] : detectSubmissionAnomalies(rows, ledgerRows, ctx.now ? ctx.now() : Date.now());
  return { total: filtered.length, submissions, ingestionAnomalies };
}

export async function getSubmission(ctx, id) {
  const doc = await ctx.db.read(`kb_submissions/${id}`);
  if (!doc) return null;
  const [linkedReview, rows, ledgerRows] = await Promise.all([
    doc.linkedReviewId ? ctx.db.read(`kb_reviews/${doc.linkedReviewId}`).catch(() => null) : null,
    ctx.db.listCollection('kb_submissions', { pageSize: 250 }).catch(() => []),
    ctx.db.listCollection('kb_ingest_ledger', { pageSize: 200 }).catch(() => []),
  ]);
  const targetKey = computeIngestionKey({
    driveId: doc.rawPayload?.driveId,
    sourceMatterRef: doc.sourceMatterRef,
    title: doc.rawPayload?.title,
    contentSha256: doc.contentSha256,
  });
  const anomalies = detectSubmissionAnomalies(rows, ledgerRows, ctx.now ? ctx.now() : Date.now());
  const ingestionAnomaly = anomalies.find((a) => a.key === targetKey) || null;
  const relatedSubmissions = rows
    .filter((r) => r.id !== doc.id && computeIngestionKey({
      driveId: r.rawPayload?.driveId,
      sourceMatterRef: r.sourceMatterRef,
      title: r.rawPayload?.title,
      contentSha256: r.contentSha256,
    }) === targetKey)
    .slice(0, 12)
    .map((r) => ({ id: r.id, submissionNumber: r.submissionNumber, status: r.status, originApp: r.originApp, feederId: r.rawPayload?.feederId || '', submittedAt: r.submittedAt || r.createdAt }));
  return { submission: doc, linkedReview, ingestionAnomaly, relatedSubmissions };
}

export async function createSubmission(ctx, payload = {}, actor = {}) {
  const nowMs = ctx.now();
  const nowIso = new Date(nowMs).toISOString();
  const isSimulation = Boolean(payload.isSimulation);
  const id = String(payload.id || `sub_${randomUUID().slice(0, 12)}`).replace(/[^A-Za-z0-9_-]/g, '_');
  const kind = SUBMISSION_KINDS.has(payload.kind) ? payload.kind : 'precedent_candidate';
  const originApp = SUBMISSION_ORIGINS.has(payload.originApp) ? payload.originApp : (actor?.type === 'spoke' ? 'legal_desk' : 'manual');
  const raw = payload.rawPayload && typeof payload.rawPayload === 'object' ? payload.rawPayload : {};

  const title = String(raw.title || payload.title || raw.question || payload.question || 'Untitled Knowledge Submission').trim();
  const contentPreview = String(raw.contentPreview || raw.content || payload.contentPreview || payload.content || '').trim();
  const question = String(raw.question || payload.question || '').trim();
  const approvedAnswer = String(raw.approvedAnswer || payload.approvedAnswer || '').trim();
  const fallbackPosition = String(raw.fallbackPosition || payload.fallbackPosition || '').trim();
  const category = normalizeCategory(raw.category || payload.category || title, 'general');
  const knowledgeLayer = normalizeLayer(
    raw.knowledgeLayer || payload.knowledgeLayer || inferKnowledgeLayer({ originApp, title, summary: contentPreview }),
    'core',
  );
  const driveId = String(raw.driveId || payload.driveId || '').trim();
  const driveModifiedTime = String(raw.driveModifiedTime || payload.driveModifiedTime || '').trim();
  const driveContentSha256 = String(raw.driveContentSha256 || payload.driveContentSha256 || '').trim();
  const feederId = String(raw.feederId || payload.feederId || '').trim();
  const suppressIfDuplicate = payload.suppressIfDuplicate !== undefined
    ? Boolean(payload.suppressIfDuplicate)
    : AUTOMATED_DEDUPE_ORIGINS.has(originApp);

  const screenText = [title, question, approvedAnswer, fallbackPosition, contentPreview].filter(Boolean).join('\n');
  const injection = detectPromptInjection(screenText);
  const pii = detectUnredactedPii(screenText);
  const contentSha256 = sha256(screenText);
  const normTitle = normalizeSubjectTitle(title);

  const existing = await ctx.db.listCollection('kb_submissions', { pageSize: 250 }).catch(() => []);
  const duplicate = existing.find((s) => {
    if (!suppressIfDuplicate && s.status === 'rejected') return false;
    if (s.contentSha256 === contentSha256) return true;
    if (suppressIfDuplicate && driveId && s.rawPayload?.driveId === driveId) {
      if (driveContentSha256 && s.rawPayload?.driveContentSha256 === driveContentSha256) return true;
      if (driveModifiedTime && s.rawPayload?.driveModifiedTime === driveModifiedTime) return true;
      if (['pending_agent', 'agent_triaging', 'needs_curator_review'].includes(s.status)) return true;
      if (s.status === 'rejected' && !driveContentSha256 && !driveModifiedTime) return true;
    }
    return false;
  });

  if (suppressIfDuplicate && duplicate && !injection.hit) {
    if (originApp === 'drive_watch' && ['rejected', 'approved', 'merged'].includes(duplicate.status)) {
      return {
        submission: duplicate,
        wake: { skipped: true, reason: 'duplicate_closed_drive_watch' },
        deduplicated: true,
        anomaly: null,
      };
    }
    const attempt = await recordIngestionAttempt(ctx, {
      title,
      driveId,
      sourceMatterRef: payload.sourceMatterRef || (driveId ? `drive:${driveId}` : ''),
      originApp,
      feederId,
      submissionId: duplicate.id,
      status: duplicate.status,
      contentSha256: driveContentSha256 || contentSha256,
      suppressed: true,
    });
    const nextSuppressedCount = Number(duplicate.suppressedRepeatCount || 0) + 1;
    const updatedDup = {
      ...duplicate,
      suppressedRepeatCount: nextSuppressedCount,
      lastSuppressedAt: nowIso,
      updatedAt: nowIso,
    };
    await ctx.db.write(`kb_submissions/${duplicate.id}`, updatedDup).catch(() => {});

    let wake = { skipped: true };
    if (attempt.shouldWakeAnomaly && attempt.anomaly && payload.wakeCurator !== false) {
      const a = attempt.anomaly;
      wake = await wakeParacleteAgent(ctx, {
        eventKey: `ingest_anomaly_${attempt.ledger.id}_${Math.floor(nowMs / 3_600_000)}`,
        title: `Ingestion Loop Suppressed: ${a.title} (${a.count}x)`,
        entityId: duplicate.id,
        entityNumber: duplicate.submissionNumber || '',
        portalPath: '/inbox',
        summaryLine: `${a.kind} detected (${a.count} attempts, ${a.suppressedCount} suppressed) across [${a.origins.join(', ')}]`,
        instruction: [
          `Knowledge Desk detected and suppressed a recurring ingestion loop (${a.kind}) for "${a.title}"${a.driveId ? ` (driveId: ${a.driveId})` : ''}.`,
          `Canonical submission: ${duplicate.submissionNumber || duplicate.id} (${duplicate.id}, status=${duplicate.status}).`,
          `Probable cause: ${a.probableCause}`,
          `Run kb-desk-inbox list --json to check any older duplicate copies still in pending_agent, close redundant copies with kb-desk-inbox status <id> --to merged --reason "Repeat-ingestion loop: duplicate of ${duplicate.id}", and alert the admin concisely on Copilot/Chat if a feeder needs adjustment.`,
        ].join('\n'),
        meta: {
          anomaly_kind: a.kind,
          drive_id: a.driveId,
          canonical_submission_id: duplicate.id,
          isSimulation,
        },
      }).catch((err) => ({ error: err.message }));
      if (wake?.queued) await markAnomalyWakeSent(ctx, attempt.ledger.id, nowMs);
    }

    return {
      submission: updatedDup,
      deduplicated: true,
      suppressed: true,
      existingSubmissionId: duplicate.id,
      ingestionAnomaly: attempt.anomaly,
      wake,
    };
  }

  const abstracted = abstractDocument(contentPreview || approvedAnswer || title, {
    title,
    category,
    knowledgeLayer,
  });

  const submissionNumber = payload.submissionNumber || (await allocateSubmissionNumber(ctx, isSimulation));
  const status = injection.hit ? 'quarantine' : 'pending_agent';
  const copilotThreadId = `kb-sub-${id}`;

  const rawPayload = {
    title,
    normalizedTitle: normTitle,
    category,
    subcategory: String(raw.subcategory || payload.subcategory || ''),
    knowledgeLayer,
    topic: String(raw.topic || payload.topic || ''),
    driveId,
    driveModifiedTime,
    driveContentSha256,
    webViewLink: String(raw.webViewLink || payload.webViewLink || ''),
    ownerEmail: String(raw.ownerEmail || payload.ownerEmail || ''),
    departmentOwner: String(raw.departmentOwner || payload.departmentOwner || ''),
    originAgent: String(raw.originAgent || payload.originAgent || ''),
    feederId,
    engagementId: String(raw.engagementId || payload.engagementId || ''),
    autoClassify: Boolean(raw.autoClassify ?? payload.autoClassify),
    agentRationale: String(raw.agentRationale || raw.rationale || payload.rationale || '').slice(0, 1200),
    abstract: String(raw.abstract || abstracted.abstract || ''),
    keyFacts: Array.isArray(raw.keyFacts) && raw.keyFacts.length ? raw.keyFacts : abstracted.keyFacts,
    keywords: Array.isArray(raw.keywords) && raw.keywords.length ? raw.keywords : abstracted.keywords,
    attachments: Array.isArray(raw.attachments) ? raw.attachments : [],
    gcsObjects: Array.isArray(raw.gcsObjects) ? raw.gcsObjects : [],
    question,
    approvedAnswer,
    fallbackPosition,
    contentPreview: contentPreview.slice(0, 16_000),
    previousContent: String(raw.previousContent || '').slice(0, 8_000),
    previousSha256: String(raw.previousSha256 || ''),
    sourceDocIds: Array.isArray(raw.sourceDocIds) ? raw.sourceDocIds.filter(Boolean) : [],
    supportingQuotes: Array.isArray(raw.supportingQuotes) ? raw.supportingQuotes : [],
    redactTerms: Array.isArray(raw.redactTerms) ? raw.redactTerms.filter(Boolean) : [],
    affectedPrecedentIds: Array.isArray(raw.affectedPrecedentIds) ? raw.affectedPrecedentIds.filter(Boolean) : [],
    threadHint: String(raw.threadHint || ''),
  };

  const humanAction = !isAgentOrSystem(actor) && actor?.type === 'human' && (originApp === 'manual' || originApp === 'upload_drop') && payload.countHumanChars
    ? [makeActionEntry(actor, 'submit_manual', title.length + contentPreview.length, `Submitted ${submissionNumber}`, nowMs)]
    : [];

  const record = {
    id,
    submissionNumber,
    kind,
    originApp,
    knowledgeLayer,
    status,
    sourceMatterRef: String(payload.sourceMatterRef || (driveId ? `drive:${driveId}` : submissionNumber)),
    submittedBy: String(payload.submittedBy || actor?.email || 'system'),
    submittedAt: nowIso,
    rawPayload,
    contentSha256,
    duplicateOfSubmissionId: duplicate?.id || null,
    piiPreTag: pii,
    missionId: null,
    copilotThreadId,
    linkedReviewId: null,
    linkedConflictIds: [],
    promptInjectionHit: injection.hit,
    injectionMatches: injection.matches,
    agentActions: injection.hit ? [makeActionEntry({ type: 'system', email: 'guard@knowledge-desk' }, 'quarantine_prompt_injection', 0, injection.matches.join(', '), nowMs)] : [],
    humanActions: humanAction,
    metrics: {
      humanActionCount: humanAction.length,
      humanCharsTyped: humanAction.reduce((a, b) => a + b.charsTyped, 0),
      agentActionCount: injection.hit ? 1 : 0,
    },
    isSimulation,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  await ctx.db.createOnly(`kb_submissions/${id}`, record);
  const attempt = await recordIngestionAttempt(ctx, {
    title,
    driveId,
    sourceMatterRef: record.sourceMatterRef,
    originApp,
    feederId,
    submissionId: id,
    status,
    contentSha256: driveContentSha256 || contentSha256,
    suppressed: false,
  }).catch(() => ({ anomaly: null, ledger: null, shouldWakeAnomaly: false }));
  await recordAuditEvent(ctx, {
    traceId: newTraceId(),
    action: injection.hit ? 'submission.quarantined' : 'submission.created',
    summary: injection.hit
      ? `Quarantined ${submissionNumber} for suspected prompt injection (${injection.matches.join(', ')})`
      : `Created ${kind} [${knowledgeLayer}/${category}] submission ${submissionNumber} from ${originApp}`,
    actor,
    targetId: id,
    targetNumber: submissionNumber,
    submissionId: id,
    tags: injection.hit ? ['SECURITY', 'QUARANTINE'] : [kind, originApp, knowledgeLayer, category],
    meta: { isSimulation, knowledgeLayer, category, duplicateOfSubmissionId: record.duplicateOfSubmissionId },
  });

  let wake = { skipped: true };
  if (!injection.hit && payload.wakeCurator !== false) {
    const targetAction = knowledgeLayer === 'pulse' ? 'publish_pulse_update' : 'publish_new_source';
    const cliHints = kind === 'source_doc' || kind === 'qa_sheet'
      ? `Run kb-desk-inbox get ${id}, inspect Drive/email/attachment content read-only, run kb-check-pii and kb-search, classify layer (${knowledgeLayer}) & category (${category}), and stage a 1-click ${targetAction} (or conflict) review card via kb-desk-stage create --layer ${knowledgeLayer}.`
      : `Run kb-desk-inbox get ${id}, run kb-check-pii (scrubbing emails and counterparty terms) and kb-verify-quotes / kb-search, then stage a 1-click publish_new_precedent or merge_precedent card via kb-desk-stage create.`;
    wake = await wakeParacleteAgent(ctx, {
      eventKey: `${submissionNumber}_${nowMs}`,
      title: `${submissionNumber}: ${title}`,
      entityId: id,
      entityNumber: submissionNumber,
      portalPath: '/inbox',
      summaryLine: `Layer: ${knowledgeLayer.toUpperCase()} | Category: ${category} | Kind: ${kind} | Origin: ${originApp}`,
      instruction: `${cliHints}\nSubmission ID: ${id}\nCopilot Thread: ${copilotThreadId}`,
      meta: {
        submission_id: id,
        submission_number: submissionNumber,
        kind,
        knowledge_layer: knowledgeLayer,
        category,
        origin_app: originApp,
        copilot_thread_id: copilotThreadId,
        isSimulation,
      },
    }).catch((err) => ({ error: err.message }));
  }

  return { submission: record, wake, ...(attempt?.anomaly ? { ingestionAnomaly: attempt.anomaly } : {}) };
}

export async function updateSubmission(ctx, id, payload = {}, actor = {}) {
  const cur = await ctx.db.read(`kb_submissions/${id}`);
  if (!cur) return null;
  const nowMs = ctx.now();
  const nowIso = new Date(nowMs).toISOString();

  const nextStatus = payload.status && SUBMISSION_STATUSES.has(payload.status) ? payload.status : cur.status;
  const action = makeActionEntry(actor, payload.promptInjectionHit ? 'quarantine' : `status:${nextStatus}`, 0, payload.reason || '', nowMs);
  const agentActions = isAgentOrSystem(actor) ? [...(cur.agentActions || []), action] : (cur.agentActions || []);
  const humanActions = !isAgentOrSystem(actor) ? [...(cur.humanActions || []), action] : (cur.humanActions || []);

  const updated = {
    ...cur,
    status: nextStatus,
    ...(payload.missionId ? { missionId: String(payload.missionId) } : {}),
    ...(payload.linkedReviewId ? { linkedReviewId: String(payload.linkedReviewId) } : {}),
    ...(Array.isArray(payload.linkedConflictIds) ? { linkedConflictIds: [...new Set(payload.linkedConflictIds)] } : {}),
    ...(payload.promptInjectionHit !== undefined ? { promptInjectionHit: Boolean(payload.promptInjectionHit) } : {}),
    agentActions,
    humanActions,
    metrics: {
      humanActionCount: humanActions.length,
      humanCharsTyped: humanActions.reduce((a, b) => a + (b.charsTyped || 0), 0),
      agentActionCount: agentActions.length,
    },
    updatedAt: nowIso,
  };

  await ctx.db.write(`kb_submissions/${id}`, updated);
  await recordAuditEvent(ctx, {
    traceId: newTraceId(),
    action: nextStatus === 'quarantine' ? 'submission.quarantined' : 'submission.updated',
    summary: `Submission ${cur.submissionNumber || id} -> ${nextStatus}${payload.reason ? `: ${payload.reason}` : ''}`,
    actor,
    targetId: id,
    targetNumber: cur.submissionNumber,
    submissionId: id,
  });

  return { submission: updated };
}
