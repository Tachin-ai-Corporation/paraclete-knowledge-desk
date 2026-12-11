// lib/desk-core/paraclete-chat.mjs: Slide-out & inline Knowledge Curator Copilot chat backed
// by host Paraclete `(default)` Firestore (`threads`, `messages`, `work`), injecting live
// submission, 1-click review card, contradiction, or source context into `knowledge-curator`.

import { createHash, randomBytes } from 'node:crypto';

export const AGENT_SENDER = 'agent';
export const MAX_MESSAGE_CHARS = 16_000;
const DEFAULT_PAGE = 50;
const MAX_PAGE = 100;
const RECENT_FOR_SEND = 20;
const PRESENCE_SCAN = 150;
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

export const OPEN_WORK_STATUSES = Object.freeze([
  'pending', 'planned', 'queued', 'active', 'waiting', 'awaiting_approval', 'needs_input', 'needs_review', 'blocked',
]);

const CONTEXT_TAG_RE = /^<knowledge_desk_context>[\s\S]*?<\/knowledge_desk_context>\s*/;

const clip = (text, max) => {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};

function newDocId() {
  return [...randomBytes(20)].map((b) => ALPHABET[b % ALPHABET.length]).join('');
}

function isoOf(val) {
  if (val instanceof Date) return val.toISOString();
  return typeof val === 'string' && val ? val : null;
}

function senderNameOf(actor = {}) {
  return String(actor.displayName || actor.name || '').trim() || String(actor.email || 'user').split('@')[0];
}

export function resolveCopilotThreadId(email, context = null) {
  const explicit = String(context?.threadId || context?.copilotThreadId || '').trim();
  if (explicit && /^[a-zA-Z0-9_-]{4,96}$/.test(explicit)) return explicit;
  if (context?.reviewId) return `kb-rev-${String(context.reviewId).replace(/[^a-zA-Z0-9_-]/g, '_')}`;
  if (context?.submissionId) return `kb-sub-${String(context.submissionId).replace(/[^a-zA-Z0-9_-]/g, '_')}`;
  if (context?.conflictId) return `kb-conf-${String(context.conflictId).replace(/[^a-zA-Z0-9_-]/g, '_')}`;

  const normalized = String(email || '').trim().toLowerCase();
  if (!normalized) throw new Error('resolveCopilotThreadId: email is required');
  return `kb-desk-${createHash('sha256').update(normalized).digest('hex').slice(0, 32)}`;
}

export function stripContextEnvelope(text) {
  return String(text ?? '').replace(CONTEXT_TAG_RE, '').trim();
}

export function earsWouldDrop(fullText, previousOwnRows, nowMs, { cooldownMs = 2000, dedupMs = 30_000, agentName = 'Knowledge Curator' } = {}) {
  const key = String(fullText || '').trim().toLowerCase();
  const timed = (previousOwnRows || [])
    .map((m) => ({ m, at: Date.parse(isoOf(m.timestamp) || '') }))
    .filter(({ at }) => Number.isFinite(at))
    .sort((a, b) => b.at - a.at);

  const latest = timed[0];
  if (latest && cooldownMs > 0 && nowMs - latest.at < cooldownMs) {
    const wait = Math.max(1, Math.ceil((cooldownMs - (nowMs - latest.at)) / 1000));
    return { status: 429, message: `${agentName} takes one message at a time: try again in ${wait}s` };
  }
  const repeat = timed.find(({ m, at }) => (
    nowMs - at < dedupMs && String(m.text || '').trim().toLowerCase() === key
  ));
  if (repeat) {
    const wait = Math.max(1, Math.round((nowMs - repeat.at) / 1000));
    return { status: 409, message: `You sent this exact message ${wait}s ago. Reword it or wait a moment.` };
  }
  return null;
}

export function shapeCopilotMessage(row, agentName = 'Knowledge Curator') {
  const fromAgent = row.sender === AGENT_SENDER;
  const rawText = typeof row.text === 'string' ? row.text : '';
  const visibleText = fromAgent
    ? rawText
    : (typeof row.display_text === 'string' && row.display_text.trim() ? row.display_text : stripContextEnvelope(rawText));

  return {
    id: row.id,
    from: fromAgent ? 'agent' : 'user',
    sender: typeof row.sender === 'string' ? row.sender : '',
    sender_name: row.sender_name || (fromAgent ? agentName : row.sender || ''),
    text: visibleText,
    timestamp: isoOf(row.timestamp),
    processed: row.processed === true,
    thread_id: typeof row.thread_id === 'string' && row.thread_id ? row.thread_id : null,
    view_context: row.view_context || null,
    attachments: Array.isArray(row.attachments) ? row.attachments : [],
  };
}

export async function buildViewContextBlock(ctx, rawContext = {}, actor = {}) {
  if (!rawContext || rawContext.includeContext === false) {
    return { block: '', meta: null };
  }
  const page = String(rawContext.page || 'overview').trim().toLowerCase();
  const org = (await ctx.db.read('org_settings/default').catch(() => null)) || {};
  const portalUrl = org.customDomain ? `https://${org.customDomain}` : (org.defaultUrl || '');

  if (rawContext.reviewId) {
    const rev = await ctx.db.read(`kb_reviews/${String(rawContext.reviewId)}`).catch(() => null);
    if (rev) {
      const lines = [
        '<knowledge_desk_context>',
        `Screen: Knowledge Desk 1-Click Review (${portalUrl ? `${portalUrl}/reviews/${rev.id}` : rev.id})`,
        `Viewer: ${actor.email || 'curator'} (${actor.role || 'curator'})`,
        `Review ID: ${rev.id} | Action: ${rev.actionType} | Status: ${rev.status}`,
        `Submission ID: ${rev.submissionId || 'none'} | Title: ${clip(rev.title, 140)}`,
        `Category: ${rev.sanitizedProposal?.category || 'general'} | Summary: ${clip(rev.executiveSummary, 320)}`,
        ...(rev.sanitizedProposal?.question ? [`Proposal Question: ${clip(rev.sanitizedProposal.question, 180)}`] : []),
        ...(rev.sanitizedProposal?.approvedAnswer ? [`Proposal Answer: ${clip(rev.sanitizedProposal.approvedAnswer, 350)}`] : []),
        `Instructions: Assist the reviewer with ${rev.id}. Use kb-desk-stage update ${rev.id} to revise category, proposal, or citations, kb-check-pii / kb-verify-quotes to re-verify text, or kb-desk-chase upsert to ping an owner.`,
        '</knowledge_desk_context>',
      ];
      return { block: lines.join('\n'), meta: { page: 'review', label: `Review · ${clip(rev.title, 40)}`, reviewId: rev.id, submissionId: rev.submissionId || '' } };
    }
  }

  if (rawContext.submissionId) {
    const sub = await ctx.db.read(`kb_submissions/${String(rawContext.submissionId)}`).catch(() => null);
    if (sub) {
      const lines = [
        '<knowledge_desk_context>',
        `Screen: Knowledge Desk Submission (${sub.submissionNumber || sub.id})`,
        `Viewer: ${actor.email || 'curator'} (${actor.role || 'curator'})`,
        `Submission ID: ${sub.id} (${sub.submissionNumber || ''}) | Kind: ${sub.kind} | Origin: ${sub.originApp} | Status: ${sub.status}`,
        `Title: ${clip(sub.rawPayload?.title || sub.rawPayload?.question || '', 140)} | Linked Review: ${sub.linkedReviewId || 'none'}`,
        `Instructions: Inspect submission ${sub.id} via kb-desk-inbox get ${sub.id}, run kb-check-pii / kb-verify-quotes / kb-search, and answer or update staged reviews.`,
        '</knowledge_desk_context>',
      ];
      return { block: lines.join('\n'), meta: { page: 'submission', label: `${sub.submissionNumber || sub.id}`, submissionId: sub.id } };
    }
  }

  if (rawContext.conflictId) {
    const conf = await ctx.db.read(`kb_contradictions/${String(rawContext.conflictId)}`).catch(() => null);
    if (conf) {
      const lines = [
        '<knowledge_desk_context>',
        `Screen: Knowledge Desk Contradiction (${conf.id})`,
        `Viewer: ${actor.email || 'curator'} (${actor.role || 'curator'})`,
        `Conflict ID: ${conf.id} | Severity: ${conf.severity} | Status: ${conf.status}`,
        `Source: ${conf.sourceTitle} (${conf.sourceId}) claims "${clip(conf.sourceClaim, 160)}" vs Precedent (${conf.precedentId}) "${clip(conf.precedentClaim, 160)}"`,
        `Instructions: Help verify exact source sections with kb-verify-quotes / kb-diff-sources and update staged review ${conf.reviewId || ''} if requested.`,
        '</knowledge_desk_context>',
      ];
      return { block: lines.join('\n'), meta: { page: 'conflict', label: `Conflict · ${clip(conf.sourceTitle, 32)}`, conflictId: conf.id } };
    }
  }

  const lines = [
    '<knowledge_desk_context>',
    `Screen: Knowledge Desk (${page})${portalUrl ? ` (${portalUrl})` : ''}`,
    `Viewer: ${actor.email || 'curator'} (${actor.role || 'curator'})`,
    'Instructions: Answer Company Knowledge questions grounded in kb-search (flagging STALE sources) or inspect/update Knowledge Desk items via kb-desk-inbox, kb-desk-stage, kb-desk-conflict, and kb-desk-chase.',
    '</knowledge_desk_context>',
  ];
  return { block: lines.join('\n'), meta: { page, label: String(rawContext.label || page) } };
}

async function resolveCuratorAgentName(ctx, org = null) {
  const orgDoc = org || (await ctx.db.read('org_settings/default').catch(() => null)) || {};
  const configured = String(orgDoc.agentName || '').trim();
  if (configured && configured !== 'Knowledge Curator') return configured;
  const inst = (await ctx.defaultDb.read('agent/instance').catch(() => null)) || {};
  return String(inst.agent_name || configured || ctx.config?.agentName || 'Knowledge Curator').trim();
}

export async function listCopilotMessages(ctx, actor, { threadId = '', context = null, before = '', since = '', limit = DEFAULT_PAGE } = {}) {
  const email = String(actor?.email || '').trim().toLowerCase();
  if (!email) throw Object.assign(new Error('Actor email is required'), { status: 400 });
  const resolvedThreadId = threadId || resolveCopilotThreadId(email, context);
  const org = (await ctx.db.read('org_settings/default').catch(() => null)) || {};
  const agentName = await resolveCuratorAgentName(ctx, org);

  const cap = Math.min(Math.max(Number(limit) || DEFAULT_PAGE, 1), MAX_PAGE);
  const rows = await ctx.defaultDb.query({
    collectionId: 'messages',
    filters: [
      { field: 'thread_id', op: 'EQUAL', value: resolvedThreadId },
      ...(since ? [{ field: 'timestamp', op: 'GREATER_THAN', value: since }] : []),
      ...(before ? [{ field: 'timestamp', op: 'LESS_THAN', value: before }] : []),
    ],
    orderBy: { field: 'timestamp', direction: since ? 'ASCENDING' : 'DESCENDING' },
    limit: cap + 1,
  });

  const hasMore = rows.length > cap;
  const page = hasMore ? rows.slice(0, cap) : rows;
  const sorted = since ? page : [...page].reverse();
  return { thread_id: resolvedThreadId, has_more: hasMore, messages: sorted.map((r) => shapeCopilotMessage(r, agentName)) };
}

export async function sendCopilotMessage(ctx, actor, { text, threadId = '', context = null } = {}) {
  const email = String(actor?.email || '').trim().toLowerCase();
  if (!email) throw Object.assign(new Error('Actor email is required'), { status: 400 });
  const visibleText = String(text ?? '').trim();
  if (!visibleText) throw Object.assign(new Error('Message text cannot be empty'), { status: 400 });
  if (visibleText.length > MAX_MESSAGE_CHARS) throw Object.assign(new Error('Message text exceeds maximum length'), { status: 400 });

  const resolvedThreadId = threadId || resolveCopilotThreadId(email, context);
  const org = (await ctx.db.read('org_settings/default').catch(() => null)) || {};
  const agentName = await resolveCuratorAgentName(ctx, org);
  const nowMs = ctx.now ? ctx.now() : Date.now();
  const { block, meta } = await buildViewContextBlock(ctx, context || {}, actor);
  const fullText = block ? `${block}\n\n${visibleText}` : visibleText;

  const recent = await ctx.defaultDb.query({
    collectionId: 'messages',
    filters: [{ field: 'thread_id', op: 'EQUAL', value: resolvedThreadId }],
    orderBy: { field: 'timestamp', direction: 'DESCENDING' },
    limit: RECENT_FOR_SEND,
  }).catch(() => []);

  const ownRows = recent.filter((m) => m.sender !== AGENT_SENDER);
  const drop = earsWouldDrop(fullText, ownRows, nowMs, { agentName });
  if (drop) throw Object.assign(new Error(drop.message), { status: drop.status });

  const senderName = senderNameOf(actor);
  const existingThread = await ctx.defaultDb.read(`threads/${resolvedThreadId}`).catch(() => null);
  if (!existingThread) {
    await ctx.defaultDb.createOnly(`threads/${resolvedThreadId}`, {
      channel: 'dashboard',
      user_email: email,
      user_name: senderName,
      created_at: new Date(nowMs),
      source: 'knowledge_desk_copilot',
      ...(context?.isSimulation ? { isSimulation: true } : {}),
    }).catch(() => {});
  }

  const msgId = newDocId();
  const record = {
    text: fullText,
    display_text: visibleText,
    timestamp: new Date(nowMs),
    processed: false,
    sender: email,
    sender_name: senderName,
    thread_id: resolvedThreadId,
    attachments: [],
    source: 'knowledge_desk_copilot',
    ...(context?.isSimulation ? { isSimulation: true } : {}),
    ...(meta ? { view_context: meta } : {}),
  };
  await ctx.defaultDb.createOnly(`messages/${msgId}`, record);
  return {
    thread_id: resolvedThreadId,
    message: shapeCopilotMessage({ ...record, id: msgId, timestamp: new Date(nowMs).toISOString() }, agentName),
  };
}

export async function readCopilotPresence(ctx, actor, { threadId = '', context = null } = {}) {
  const email = String(actor?.email || '').trim().toLowerCase();
  if (!email) return { missions: [] };
  const resolvedThreadId = threadId || resolveCopilotThreadId(email, context);
  const rows = await ctx.defaultDb.query({
    collectionId: 'work',
    filters: [{ field: 'type', op: 'EQUAL', value: 'M' }],
    orderBy: { field: 'created_at', direction: 'DESCENDING' },
    limit: PRESENCE_SCAN,
  }).catch(() => []);

  const missions = rows
    .filter((w) => {
      if (!OPEN_WORK_STATUSES.includes(w.status)) return false;
      const workThread = w.source_meta?.address?.thread || w.source_meta?.address?.thread_id || w.thread_id || '';
      return workThread === resolvedThreadId;
    })
    .map((w) => ({ id: w.id, title: w.title || 'Working…', status: w.status, blocker: w.blocker || null }));
  return { missions };
}
