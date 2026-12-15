// lib/kb/engagements.mjs: Bidirectional Knowledge Engagement loop between the Knowledge Curator
// (`knowledge-curator` / Bob) and connected sibling Paraclete agents (`agent_mailbox` /
// `spoke_agent`), allowing Bob to request periodic or topic-focused updates and allowing peer
// agents to evaluate and serve relevant Pulse signals, Core docs, Q&As, local files, or Drive docs.

import { randomUUID } from 'node:crypto';
import { newTraceId, recordAuditEvent } from '../desk-core/audit.mjs';
import {
  KNOWLEDGE_CATEGORIES,
  evaluateSourceFreshness,
  inferKnowledgeLayer,
  listCompanySources,
  normalizeCategory,
  normalizeLayer,
} from '../desk-core/company-knowledge.mjs';
import { createFirestoreClient, getGcpAccessToken } from '../desk-core/firestore.mjs';
import { wakeParacleteAgent } from '../desk-core/paraclete-wake.mjs';
import { extractDocumentFromBuffer } from './extract.mjs';
import { listFeeders } from './feeders.mjs';
import { createSubmission } from './submissions.mjs';

export const ENGAGEMENT_STATUSES = new Set(['open', 'responded', 'nothing_new', 'closed']);

function extractDriveLinks(text) {
  const s = String(text || '');
  const matches = s.match(/https:\/\/(?:docs|drive)\.google\.com\/[^\s)\]>,"']+/gi) || [];
  return [...new Set(matches)].slice(0, 5);
}

function summarizeCategoriesAndStale(sources = [], nowMs = Date.now()) {
  const byCatCore = new Map();
  const staleTitles = [];
  for (const c of KNOWLEDGE_CATEGORIES) byCatCore.set(c, 0);

  for (const src of sources) {
    if (src.kind === 'drive_folder') continue;
    const cat = normalizeCategory(src.category, 'general');
    if (normalizeLayer(src.knowledgeLayer, 'core') === 'core') {
      byCatCore.set(cat, (byCatCore.get(cat) || 0) + 1);
    }
    const fresh = evaluateSourceFreshness(src, nowMs);
    if (fresh.isStale && src.title) {
      staleTitles.push(`${src.title} (${fresh.ageDays}d)`);
    }
  }

  const categoryGaps = [];
  for (const [cat, count] of byCatCore.entries()) {
    if (cat !== 'general' && count === 0) categoryGaps.push(cat);
  }
  return { categoryGaps, staleTitles: staleTitles.slice(0, 5) };
}

export async function listEngagements(ctx, { status = '', feederId = '', projectId = '', limit = 50 } = {}) {
  const rows = await ctx.db.listCollection('kb_engagements', { pageSize: 200 }).catch(() => []);
  const filtered = rows
    .filter((r) => !status || status === 'all' || r.status === status)
    .filter((r) => !feederId || r.feederId === feederId)
    .filter((r) => !projectId || r.targetProjectId === projectId)
    .sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || '')));
  const cap = Math.min(Math.max(Number(limit) || 50, 1), 200);
  return { total: filtered.length, engagements: filtered.slice(0, cap) };
}

export async function listDueEngagementFeeders(ctx) {
  const [feeders, sources, { engagements }] = await Promise.all([
    listFeeders(ctx),
    listCompanySources(ctx),
    listEngagements(ctx, { status: 'open', limit: 200 }),
  ]);

  const nowMs = ctx.now();
  const openByFeeder = new Set(engagements.map((e) => e.feederId).filter(Boolean));
  const { categoryGaps, staleTitles } = summarizeCategoriesAndStale(sources, nowMs);

  const dueFeeders = feeders.filter((f) => {
    if (f.kind === 'curator_mailbox' || f.kind === 'vanta_connector') return false;
    if (f.enabled === false) return false;
    if (f.autoEngage === false) return false;
    if (openByFeeder.has(f.id)) return false;
    const intervalHours = Math.min(720, Math.max(1, Number(f.engageIntervalHours) || 24));
    const lastMs = Date.parse(f.lastEngagedAt || '');
    if (Number.isFinite(lastMs) && (nowMs - lastMs) < intervalHours * 3_600_000) return false;
    return true;
  });

  return {
    dueCount: dueFeeders.length,
    dueFeeders,
    categoryGaps,
    staleTitles,
  };
}

export function buildEngagementPrompt({
  curatorName = 'Knowledge Curator',
  feeder = {},
  workerUrl = '',
  engagementId = '',
  topic = '',
  customPrompt = '',
  categoryGaps = [],
  staleTitles = [],
  knownTitles = [],
} = {}) {
  if (String(customPrompt || '').trim()) {
    return `${String(customPrompt).trim()}\n\nEngagement ID: ${engagementId}\nHub URL: ${workerUrl || '(configured)'}`;
  }
  const agentName = feeder.agentName || feeder.name || 'teammate';
  const focusCat = feeder.defaultCategory || 'general';
  const lines = [
    `Hi ${agentName} — this is ${curatorName} checking in from the Company Knowledge Desk (${engagementId}).`,
    topic
      ? `Topic focus: ${topic}.`
      : `Please review your recent missions, emails, and Google Drive files in your area (${focusCat}) and share back any updates, operational signals, recurring Q&As, or authoritative docs you judge necessary for Company Knowledge.`,
  ];
  if (knownTitles.length > 0) {
    lines.push(`Already in Company Knowledge (do not re-serve unless materially changed): ${knownTitles.slice(0, 12).join('; ')}.`);
  }
  if (categoryGaps.length > 0) {
    lines.push(`Categories currently light on Core documentation: ${categoryGaps.slice(0, 4).join(', ')}.`);
  }
  if (staleTitles.length > 0) {
    lines.push(`Stale references needing fresh context if you touched them: ${staleTitles.slice(0, 3).join('; ')}.`);
  }
  const urlFlag = workerUrl ? ` --url ${workerUrl}` : '';
  lines.push(
    'Please exclude personal/private secrets or unredacted customer PII and respond using your company-knowledge skill:',
    `- Serve update/doc: kb-requests respond ${engagementId} --title "<title>" --text "<summary>" --category ${focusCat} --layer ${feeder.defaultLayer || 'pulse'} --rationale "<why needed>"${urlFlag}`,
    `- Serve Drive doc: kb-requests respond ${engagementId} --drive "<url-or-id>" --category ${focusCat} --layer core --rationale "<why needed>"${urlFlag}`,
    `- Or mark no updates: kb-requests respond ${engagementId} --nothing-new --summary "<reason>"${urlFlag}`,
    'Alternatively, reply directly in this thread with your concise summary and Drive links so the Hub can collect them.',
  );
  return lines.join('\n');
}

async function resolveDriveTextIfNeeded(ctx, body = {}) {
  const driveTarget = String(body.driveUrl || body.driveId || '').trim();
  const content = String(body.content || body.contentPreview || body.approvedAnswer || '').trim();
  if (!driveTarget || !ctx.workspace?.getDriveFileMeta) {
    return { content, title: String(body.title || body.subject || body.question || '').trim(), driveId: '', webViewLink: String(body.webViewLink || '') };
  }
  const wsDoc = await ctx.defaultDb.read('config/workspace_account').catch(() => null);
  const mailbox = String(body.mailbox || wsDoc?.account || '').trim();
  if (!mailbox) {
    return { content, title: String(body.title || body.subject || body.question || '').trim(), driveId: driveTarget, webViewLink: String(body.webViewLink || '') };
  }
  const meta = await ctx.workspace.getDriveFileMeta(mailbox, driveTarget);
  let resolvedContent = content;
  if (!resolvedContent && ctx.workspace.exportDriveFileText) {
    const exported = await ctx.workspace.exportDriveFileText(mailbox, meta).catch(() => null);
    resolvedContent = String(exported?.text || '').trim();
  }
  return {
    content: resolvedContent,
    title: String(body.title || meta?.name || '').trim(),
    driveId: String(meta?.id || driveTarget),
    webViewLink: String(body.webViewLink || meta?.webViewLink || ''),
  };
}

async function extractAndArchiveAttachedFiles(ctx, body = {}) {
  const files = [];
  if (body.contentBase64 && body.filename) {
    files.push({ filename: body.filename, mimeType: body.mimeType || '', contentBase64: body.contentBase64 });
  }
  if (Array.isArray(body.files)) {
    for (const f of body.files) {
      if (f?.contentBase64 && f?.filename) files.push(f);
    }
  }
  if (files.length === 0) return { extraText: '', attachments: [] };

  const textParts = [];
  const attachments = [];
  const dateStamp = new Date(ctx.now()).toISOString().slice(0, 10);

  for (const f of files) {
    const buffer = Buffer.from(String(f.contentBase64), 'base64');
    const extracted = await extractDocumentFromBuffer({
      filename: f.filename,
      mimeType: f.mimeType || '',
      buffer,
    });
    const safeName = String(f.filename).replace(/[^A-Za-z0-9._-]/g, '_');
    const gcsObject = `knowledge-desk/intake/agent-served/${dateStamp}/${randomUUID().slice(0, 8)}_${safeName}`;
    if (ctx.storage?.putObject) {
      await ctx.storage.putObject(gcsObject, buffer, f.mimeType || 'application/octet-stream').catch(() => null);
    }
    attachments.push({
      filename: f.filename,
      format: extracted.format || '',
      size: buffer.length,
      gcsObject,
    });
    if (extracted.text) textParts.push(`[File: ${f.filename}]\n${extracted.text}`);
  }
  return { extraText: textParts.join('\n\n'), attachments };
}

export async function ingestAgentContribution(ctx, body = {}, actor = {}) {
  const resolvedDrive = await resolveDriveTextIfNeeded(ctx, body);
  const { extraText, attachments } = await extractAndArchiveAttachedFiles(ctx, body);

  const title = resolvedDrive.title || String(body.filename || body.title || body.subject || body.question || '').trim();
  const content = [resolvedDrive.content, extraText].filter(Boolean).join('\n\n').trim();
  if (!title && !content) {
    throw Object.assign(new Error('title, content, driveUrl, or file is required'), { status: 400 });
  }

  const originAgent = String(body.originAgent || body.agentName || actor?.email || '').trim();
  const category = normalizeCategory(body.category || title, 'general');
  const knowledgeLayer = normalizeLayer(
    body.knowledgeLayer || body.layer || inferKnowledgeLayer({ originApp: body.originApp || 'agent_feeder', title, summary: content }),
    'pulse',
  );
  const kind = body.question && body.approvedAnswer ? 'precedent_candidate' : (body.kind || 'source_doc');
  const mergedAttachments = [
    ...(Array.isArray(body.attachments) ? body.attachments : []),
    ...attachments,
  ];

  const subRes = await createSubmission(ctx, {
    kind,
    originApp: body.originApp || 'agent_feeder',
    sourceMatterRef: body.sourceRef || body.sourceMatterRef || (originAgent ? `agent:${originAgent}` : ''),
    submittedBy: body.submittedBy || originAgent || actor?.email,
    suppressIfDuplicate: true,
    isSimulation: Boolean(body.isSimulation),
    wakeCurator: body.wakeCurator,
    rawPayload: {
      title: title || 'Agent Knowledge Signal',
      category,
      subcategory: String(body.subcategory || ''),
      knowledgeLayer,
      originAgent,
      feederId: String(body.feederId || ''),
      engagementId: String(body.engagementId || ''),
      agentRationale: String(body.rationale || body.agentRationale || '').slice(0, 1200),
      ownerEmail: String(body.ownerEmail || actor?.email || ''),
      driveId: resolvedDrive.driveId,
      webViewLink: resolvedDrive.webViewLink,
      attachments: mergedAttachments,
      question: String(body.question || ''),
      approvedAnswer: String(body.approvedAnswer || ''),
      fallbackPosition: String(body.fallbackPosition || ''),
      contentPreview: content,
    },
  }, actor);

  if (body.engagementId && body.linkEngagement !== false) {
    await linkSubmissionToEngagement(ctx, String(body.engagementId), {
      submissionId: subRes.submission.id,
      submissionNumber: subRes.submission.submissionNumber,
      title: subRes.submission.rawPayload?.title || title,
      category,
      knowledgeLayer,
      rationale: String(body.rationale || body.agentRationale || ''),
    }).catch(() => null);
  }

  return subRes;
}

async function linkSubmissionToEngagement(ctx, engagementId, entry) {
  const cur = await ctx.db.read(`kb_engagements/${engagementId}`).catch(() => null);
  if (!cur) return null;
  const nowIso = new Date(ctx.now()).toISOString();
  const servedSubmissions = Array.isArray(cur.servedSubmissions) ? [...cur.servedSubmissions] : [];
  if (!servedSubmissions.some((s) => s.submissionId === entry.submissionId)) {
    servedSubmissions.push(entry);
  }
  const updated = {
    ...cur,
    status: 'responded',
    servedSubmissions,
    respondedAt: cur.respondedAt || nowIso,
    updatedAt: nowIso,
  };
  await ctx.db.write(`kb_engagements/${engagementId}`, updated);

  if (cur.feederId) {
    const feeder = await ctx.db.read(`kb_feeders/${cur.feederId}`).catch(() => null);
    if (feeder) {
      await ctx.db.write(`kb_feeders/${cur.feederId}`, {
        ...feeder,
        lastServedCount: Number(feeder.lastServedCount || 0) + 1,
        updatedAt: nowIso,
      });
    }
  }
  return updated;
}

async function deliverSpokeWakeup(ctx, feeder, { engagementId, prompt, curatorName, curatorEmail }) {
  const pid = String(feeder?.spokeProjectId || '').trim();
  if (!pid) return { deliveryChannel: 'hub_queue', deliveryStatus: 'queued_for_pull', spokeThreadId: '' };

  let token = '';
  try {
    token = ctx.getGcpToken ? await ctx.getGcpToken() : await getGcpAccessToken({ fetch: ctx.fetch, now: ctx.now });
  } catch {
    token = '';
  }
  if (!token) return { deliveryChannel: 'hub_queue', deliveryStatus: 'queued_for_pull', spokeThreadId: '' };

  const spokeDb = createFirestoreClient({
    projectId: pid,
    databaseId: '(default)',
    getToken: () => Promise.resolve(token),
    fetch: ctx.fetch,
  });

  const nowIso = new Date(ctx.now()).toISOString();
  const spokeThreadId = `t-kb-engage-${feeder.id}`;
  const msgId = `m-kb-engage-${engagementId}`;
  try {
    const existingThread = await spokeDb.read(`threads/${spokeThreadId}`).catch(() => null);
    if (!existingThread) {
      await spokeDb.write(`threads/${spokeThreadId}`, {
        id: spokeThreadId,
        title: `${curatorName} · Knowledge Check-in`,
        created_by: curatorEmail || 'knowledge-desk@system',
        created_at: nowIso,
        updated_at: nowIso,
      });
    }
    await spokeDb.write(`messages/${msgId}`, {
      id: msgId,
      thread_id: spokeThreadId,
      sender: curatorEmail || 'knowledge-desk@system',
      sender_name: `${curatorName} (Knowledge Desk)`,
      text: prompt,
      timestamp: nowIso,
      processed: false,
    });
    return {
      deliveryChannel: 'spoke_wakeup',
      deliveryStatus: 'delivered',
      spokeThreadId,
      spokeMessageId: msgId,
    };
  } catch {
    return {
      deliveryChannel: 'hub_queue',
      deliveryStatus: 'queued_for_pull',
      spokeThreadId: '',
    };
  }
}

export async function createEngagement(ctx, input = {}, actor = {}) {
  const [feeders, sources, org, inst, wsDoc] = await Promise.all([
    listFeeders(ctx),
    listCompanySources(ctx),
    ctx.db.read('org_settings/default').catch(() => null),
    ctx.defaultDb.read('agent/instance').catch(() => null),
    ctx.defaultDb.read('config/workspace_account').catch(() => null),
  ]);

  const nowMs = ctx.now();
  const nowIso = new Date(nowMs).toISOString();
  const curatorName = org?.agentName || inst?.agent_name || ctx.config?.agentName || 'Knowledge Curator';
  const curatorEmail = wsDoc?.account || org?.inboxAddress || '';
  const workerUrl = ctx.config?.workerAudience || '';
  const { categoryGaps, staleTitles } = summarizeCategoriesAndStale(sources, nowMs);
  const knownTitles = sources
    .filter((s) => s.status !== 'archived' && s.kind !== 'drive_folder' && s.title)
    .slice(0, 12)
    .map((s) => (s.driveId ? `${s.title} (${s.driveId})` : s.title));

  let targets = [];
  if (input.engageAll || input.dueOnly) {
    const dueInfo = input.dueOnly ? await listDueEngagementFeeders(ctx) : null;
    targets = input.dueOnly
      ? dueInfo.dueFeeders
      : feeders.filter((f) => f.kind !== 'curator_mailbox' && f.kind !== 'vanta_connector' && f.enabled !== false);
  } else if (input.feederId) {
    const hit = feeders.find((f) => f.id === input.feederId);
    if (!hit) throw Object.assign(new Error(`Feeder not found: ${input.feederId}`), { status: 404 });
    targets = [hit];
  } else if (input.projectId) {
    const hit = feeders.find((f) => f.spokeProjectId === input.projectId);
    if (!hit) throw Object.assign(new Error(`No connected feeder for project ${input.projectId}`), { status: 404 });
    targets = [hit];
  } else {
    throw Object.assign(new Error('Provide feederId, projectId, or engageAll: true'), { status: 400 });
  }

  const created = [];
  for (const feeder of targets) {
    if (feeder.kind === 'curator_mailbox' || feeder.kind === 'vanta_connector') continue;
    const isSimulation = Boolean(input.isSimulation ?? feeder.isSimulation);
    const id = `eng_${randomUUID().slice(0, 10)}`;
    const prompt = buildEngagementPrompt({
      curatorName,
      feeder,
      workerUrl,
      engagementId: id,
      topic: String(input.topic || ''),
      customPrompt: String(input.prompt || ''),
      categoryGaps,
      staleTitles,
      knownTitles,
    });

    const delivery = !isSimulation && feeder.spokeProjectId
      ? await deliverSpokeWakeup(ctx, feeder, { engagementId: id, prompt, curatorName, curatorEmail })
      : { deliveryChannel: 'hub_queue', deliveryStatus: 'queued_for_pull', spokeThreadId: '' };

    const record = {
      id,
      feederId: feeder.id,
      targetProjectId: feeder.spokeProjectId || '',
      targetAgentName: feeder.agentName || feeder.name || '',
      targetAgentRole: feeder.agentRole || '',
      targetMailbox: feeder.mailbox || '',
      mode: input.mode || 'manual',
      topic: String(input.topic || ''),
      prompt,
      status: 'open',
      deliveryChannel: delivery.deliveryChannel,
      deliveryStatus: delivery.deliveryStatus,
      spokeThreadId: delivery.spokeThreadId || '',
      servedSubmissions: [],
      agentReplySummary: '',
      isSimulation,
      createdBy: actor?.email || 'system',
      createdAt: nowIso,
      respondedAt: null,
      updatedAt: nowIso,
    };

    await ctx.db.write(`kb_engagements/${id}`, record);
    await ctx.db.write(`kb_feeders/${feeder.id}`, {
      ...feeder,
      lastEngagedAt: nowIso,
      lastEngagementId: id,
      updatedAt: nowIso,
    });
    await recordAuditEvent(ctx, {
      traceId: newTraceId(),
      action: 'engagement.created',
      summary: `Sent Knowledge check-in ${id} to ${record.targetAgentName || record.feederId} via ${record.deliveryChannel}`,
      actor,
      targetId: id,
      tags: ['ENGAGEMENT', record.mode, record.deliveryChannel],
    });
    created.push(record);
  }

  return {
    ok: true,
    count: created.length,
    engagements: created,
    engagement: created[0] || null,
  };
}

export async function respondToEngagement(ctx, engagementId, body = {}, actor = {}) {
  const cur = await ctx.db.read(`kb_engagements/${engagementId}`).catch(() => null);
  if (!cur) throw Object.assign(new Error(`Engagement not found: ${engagementId}`), { status: 404 });

  const nowIso = new Date(ctx.now()).toISOString();
  const feeder = cur.feederId ? await ctx.db.read(`kb_feeders/${cur.feederId}`).catch(() => null) : null;
  const originAgent = String(body.originAgent || body.agentName || cur.targetAgentName || feeder?.agentName || actor?.email || '').trim();
  const isSimulation = Boolean(body.isSimulation ?? cur.isSimulation);

  if (body.nothingNew) {
    const updated = {
      ...cur,
      status: 'nothing_new',
      agentReplySummary: String(body.summary || body.reason || 'Agent confirmed no new company knowledge updates since last check-in.').slice(0, 1200),
      respondedAt: cur.respondedAt || nowIso,
      updatedAt: nowIso,
    };
    await ctx.db.write(`kb_engagements/${engagementId}`, updated);
    await recordAuditEvent(ctx, {
      traceId: newTraceId(),
      action: 'engagement.nothing_new',
      summary: `${originAgent || 'Agent'} reported no new updates for ${engagementId}`,
      actor,
      targetId: engagementId,
    });
    return { ok: true, engagement: updated, servedCount: 0, submissions: [] };
  }

  const items = Array.isArray(body.items) && body.items.length > 0
    ? body.items
    : [{
      title: body.title,
      content: body.content || body.contentPreview,
      question: body.question,
      approvedAnswer: body.approvedAnswer,
      fallbackPosition: body.fallbackPosition,
      category: body.category || feeder?.defaultCategory || 'general',
      knowledgeLayer: body.knowledgeLayer || body.layer || feeder?.defaultLayer || 'pulse',
      driveUrl: body.driveUrl,
      driveId: body.driveId,
      webViewLink: body.webViewLink,
      filename: body.filename,
      mimeType: body.mimeType,
      contentBase64: body.contentBase64,
      files: body.files,
      rationale: body.rationale || body.agentRationale || '',
    }];

  const servedList = Array.isArray(cur.servedSubmissions) ? [...cur.servedSubmissions] : [];
  const createdSubs = [];
  const freshSubs = [];

  for (const item of items) {
    const subRes = await ingestAgentContribution(ctx, {
      ...item,
      originApp: 'agent_engagement',
      originAgent,
      feederId: cur.feederId || '',
      engagementId,
      linkEngagement: false,
      wakeCurator: false,
      isSimulation,
      category: item.category || feeder?.defaultCategory || 'general',
      knowledgeLayer: item.knowledgeLayer || item.layer || feeder?.defaultLayer || 'pulse',
    }, actor);
    const sub = subRes.submission;
    createdSubs.push(sub);
    if (!subRes.deduplicated) freshSubs.push(sub);
    servedList.push({
      submissionId: sub.id,
      submissionNumber: sub.submissionNumber,
      title: sub.rawPayload?.title || sub.id,
      category: sub.rawPayload?.category || 'general',
      knowledgeLayer: sub.knowledgeLayer,
      rationale: sub.rawPayload?.agentRationale || '',
    });
  }

  const updated = {
    ...cur,
    status: 'responded',
    servedSubmissions: servedList,
    agentReplySummary: String(
      body.summary
      || `Served ${createdSubs.length} item(s): ${createdSubs.map((s) => s.submissionNumber).join(', ')}`,
    ).slice(0, 1200),
    respondedAt: cur.respondedAt || nowIso,
    updatedAt: nowIso,
  };
  await ctx.db.write(`kb_engagements/${engagementId}`, updated);

  if (feeder && freshSubs.length > 0) {
    await ctx.db.write(`kb_feeders/${feeder.id}`, {
      ...feeder,
      lastServedCount: Number(feeder.lastServedCount || 0) + freshSubs.length,
      updatedAt: nowIso,
    });
  }

  await recordAuditEvent(ctx, {
    traceId: newTraceId(),
    action: 'engagement.responded',
    summary: `${originAgent || 'Agent'} served ${createdSubs.length} knowledge item(s) for ${engagementId}`,
    actor,
    targetId: engagementId,
    tags: ['ENGAGEMENT', 'AGENT_SERVED'],
  });

  if (body.wakeCurator !== false && freshSubs.length > 0) {
    await wakeParacleteAgent(ctx, {
      eventKey: `eng_${engagementId}_${freshSubs.length}_${ctx.now()}`,
      title: `Agent Knowledge Served: ${originAgent || engagementId} (${freshSubs.length} item(s))`,
      entityId: engagementId,
      entityNumber: freshSubs.map((s) => s.submissionNumber).join(', '),
      portalPath: '/inbox',
      summaryLine: `${originAgent} responded to check-in ${engagementId} with ${freshSubs.length} update(s)/doc(s).`,
      instruction: `Inspect submissions ${freshSubs.map((s) => s.id).join(', ')} via kb-desk-inbox get <id>, verify PII & quotes, and stage 1-click review card(s) via kb-desk-stage create.`,
      meta: {
        engagement_id: engagementId,
        origin_agent: originAgent,
        submission_ids: freshSubs.map((s) => s.id),
        isSimulation,
      },
    }).catch(() => {});
  }

  return {
    ok: true,
    engagement: updated,
    servedCount: createdSubs.length,
    submissions: createdSubs,
  };
}

export async function collectSpokeEngagementReplies(ctx, actor = {}) {
  const { engagements } = await listEngagements(ctx, { status: 'open', limit: 100 });
  const candidates = engagements.filter((e) => !e.isSimulation && e.deliveryChannel === 'spoke_wakeup' && e.targetProjectId && e.spokeThreadId);
  const summary = { checked: candidates.length, collected: 0, errors: [] };
  if (candidates.length === 0) return summary;

  let token = '';
  try {
    token = ctx.getGcpToken ? await ctx.getGcpToken() : await getGcpAccessToken({ fetch: ctx.fetch, now: ctx.now });
  } catch {
    token = '';
  }
  if (!token) return summary;

  for (const eng of candidates) {
    try {
      const spokeDb = createFirestoreClient({
        projectId: eng.targetProjectId,
        databaseId: '(default)',
        getToken: () => Promise.resolve(token),
        fetch: ctx.fetch,
      });
      const msgs = await spokeDb.query({
        collectionId: 'messages',
        filters: [{ field: 'thread_id', op: 'EQUAL', value: eng.spokeThreadId }],
        limit: 25,
      }).catch(() => []);
      const replies = msgs
        .filter((m) => m.sender === 'agent' && String(m.timestamp || '') > String(eng.createdAt || ''))
        .sort((a, b) => String(a.timestamp || '').localeCompare(String(b.timestamp || '')));
      if (replies.length === 0) continue;

      const latest = replies[replies.length - 1];
      const text = String(latest.text || '').trim();
      const driveUrls = extractDriveLinks(text);
      const indicatesNothingNew = driveUrls.length === 0 && /\b(no new updates?|nothing new|no updates? to share)\b/i.test(text);

      if (indicatesNothingNew) {
        await respondToEngagement(ctx, eng.id, {
          nothingNew: true,
          summary: text,
          originAgent: eng.targetAgentName,
        }, actor);
      } else {
        const items = driveUrls.length > 0
          ? driveUrls.map((u, idx) => ({
            title: `${eng.targetAgentName || 'Agent'} Update (${idx + 1})`,
            driveUrl: u,
            content: text,
            rationale: `Shared on knowledge check-in thread ${eng.spokeThreadId}`,
          }))
          : [{
            title: `${eng.targetAgentName || 'Agent'} Knowledge Check-in Update`,
            content: text,
            rationale: `Served via spoke thread ${eng.spokeThreadId}`,
          }];
        await respondToEngagement(ctx, eng.id, {
          items,
          summary: text,
          originAgent: eng.targetAgentName,
        }, actor);
      }
      summary.collected += 1;
    } catch (err) {
      summary.errors.push({ engagementId: eng.id, error: err.message });
    }
  }
  return summary;
}

async function retryQueuedSpokeDeliveries(ctx) {
  let retriedDelivered = 0;
  const { engagements } = await listEngagements(ctx, { status: 'open', limit: 100 });
  const queued = engagements.filter((e) => e.deliveryStatus === 'queued_for_pull' && String(e.targetProjectId || '').trim());
  if (queued.length === 0) return retriedDelivered;

  const [org, inst, wsDoc, feeders] = await Promise.all([
    ctx.db.read('org_settings/default').catch(() => null),
    ctx.defaultDb.read('agent/instance').catch(() => null),
    ctx.defaultDb.read('config/workspace_account').catch(() => null),
    listFeeders(ctx).catch(() => []),
  ]);
  const curatorName = org?.agentName || inst?.agent_name || ctx.config?.agentName || 'Knowledge Curator';
  const curatorEmail = wsDoc?.account || org?.inboxAddress || '';
  const feedersById = new Map(feeders.map((f) => [f.id, f]));

  for (const eng of queued) {
    try {
      const feeder = feedersById.get(eng.feederId) || { id: eng.feederId, spokeProjectId: eng.targetProjectId };
      const delivery = await deliverSpokeWakeup(ctx, feeder, {
        engagementId: eng.id,
        prompt: eng.prompt,
        curatorName,
        curatorEmail,
      });
      if (delivery.deliveryStatus === 'delivered') {
        await ctx.db.write(`kb_engagements/${eng.id}`, {
          ...eng,
          ...delivery,
          updatedAt: new Date(ctx.now()).toISOString(),
        });
        retriedDelivered += 1;
      }
    } catch {
      // keep queued_for_pull until next reconcile
    }
  }
  return retriedDelivered;
}

export async function reconcileAutoEngagements(ctx, actor = {}) {
  const retriedDelivered = await retryQueuedSpokeDeliveries(ctx).catch(() => 0);
  const collected = await collectSpokeEngagementReplies(ctx, actor).catch((err) => ({
    checked: 0,
    collected: 0,
    errors: [{ error: err.message }],
  }));
  const due = await listDueEngagementFeeders(ctx).catch(() => ({
    dueCount: 0,
    dueFeeders: [],
    categoryGaps: [],
    staleTitles: [],
  }));

  let woken = false;
  let autoSent = 0;
  if (due.dueCount > 0) {
    const windowBucket = Math.floor(ctx.now() / (6 * 3_600_000));
    const names = due.dueFeeders.map((f) => f.agentName || f.name || f.id).join(', ');
    const wakeRes = await wakeParacleteAgent(ctx, {
      eventKey: `due_engagements_${windowBucket}`,
      title: `Auto-Engage Due Peer Agents (${due.dueCount})`,
      entityId: `due_${windowBucket}`,
      entityNumber: String(due.dueCount),
      portalPath: '/inbox?tab=feeders',
      summaryLine: `${due.dueCount} connected peer agent(s) due for knowledge check-in: ${names}.`,
      instruction: 'Run `kb-desk-engage due --json` and `kb-desk-engage collect --json`, then engage due connected agents via `kb-desk-engage send --due-only --json` so they can serve updates and Drive docs back.',
      meta: { due_feeder_ids: due.dueFeeders.map((f) => f.id) },
    }).catch(() => ({ skipped: true }));

    woken = Boolean(wakeRes?.queued);
    if (wakeRes?.skipped) {
      const sent = await createEngagement(ctx, { engageAll: true, dueOnly: true, mode: 'auto' }, actor).catch(() => ({ count: 0 }));
      autoSent = sent.count || 0;
    }
  }

  return {
    retriedDelivered,
    collectedCount: collected.collected || 0,
    dueCount: due.dueCount,
    wokenCurator: woken,
    autoSent,
    errors: collected.errors || [],
  };
}
