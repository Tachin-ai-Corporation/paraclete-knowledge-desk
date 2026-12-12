// lib/kb/feeders.mjs: Knowledge feeder registry (`kb_feeders`) covering the Curator's own
// mailbox, other Paraclete agents' Workspace inboxes (`agent_mailbox`), spoke OIDC push feeders
// (`spoke_agent`), and categorical Drive sources (`drive_category_source`).

import { randomUUID } from 'node:crypto';
import { newTraceId, recordAuditEvent } from '../desk-core/audit.mjs';
import { normalizeCategory, normalizeLayer } from '../desk-core/company-knowledge.mjs';

export const FEEDER_KINDS = new Set([
  'curator_mailbox',
  'agent_mailbox',
  'spoke_agent',
  'drive_category_source',
  'vanta_connector',
]);

export function sanitizeEmail(raw) {
  return String(raw || '').trim().toLowerCase();
}

export async function ensureDefaultCuratorFeeder(ctx) {
  const [wsDoc, org] = await Promise.all([
    ctx.defaultDb.read('config/workspace_account').catch(() => null),
    ctx.db.read('org_settings/default').catch(() => null),
  ]);
  const mailbox = sanitizeEmail(wsDoc?.account || org?.inboxAddress || '');
  if (!mailbox || mailbox.endsWith('@example.com')) return null;

  const existing = await ctx.db.read('kb_feeders/feeder_curator_mailbox').catch(() => null);
  if (existing && existing.mailbox === mailbox) return existing;

  const nowIso = new Date(ctx.now()).toISOString();
  const record = {
    id: 'feeder_curator_mailbox',
    kind: 'curator_mailbox',
    name: `${org?.agentName || 'Knowledge Curator'} Direct Inbox`,
    mailbox,
    agentName: org?.agentName || 'Knowledge Curator',
    agentRole: 'knowledge-curator',
    defaultCategory: 'general',
    defaultLayer: 'core',
    enabled: existing?.enabled ?? true,
    includeAttachments: true,
    lastSyncAt: existing?.lastSyncAt || null,
    lastIngestedCount: existing?.lastIngestedCount || 0,
    lastError: existing?.lastError || null,
    createdAt: existing?.createdAt || nowIso,
    updatedAt: nowIso,
  };
  await ctx.db.write(`kb_feeders/${record.id}`, record);
  return record;
}

export async function listFeeders(ctx) {
  await ensureDefaultCuratorFeeder(ctx).catch(() => null);
  const rows = await ctx.db.listCollection('kb_feeders', { pageSize: 200 }).catch(() => []);
  return rows.sort((a, b) => {
    if (a.kind === 'curator_mailbox' && b.kind !== 'curator_mailbox') return -1;
    if (b.kind === 'curator_mailbox' && a.kind !== 'curator_mailbox') return 1;
    return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
  });
}

export async function upsertFeeder(ctx, input = {}, actor = {}) {
  const kind = FEEDER_KINDS.has(input.kind) ? input.kind : 'agent_mailbox';
  const mailbox = sanitizeEmail(input.mailbox || input.email || '');
  if ((kind === 'agent_mailbox' || kind === 'curator_mailbox') && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mailbox)) {
    throw Object.assign(new Error('Valid Workspace mailbox email is required for inbox feeders'), { status: 400 });
  }
  const nowIso = new Date(ctx.now()).toISOString();
  const id = String(
    input.id || (kind === 'curator_mailbox'
      ? 'feeder_curator_mailbox'
      : `feeder_${randomUUID().slice(0, 10)}`),
  ).replace(/[^A-Za-z0-9_-]/g, '_');

  const existing = await ctx.db.read(`kb_feeders/${id}`).catch(() => null);
  const name = String(
    input.name
    || existing?.name
    || (input.agentName ? `${input.agentName} Inbox` : (mailbox ? `${mailbox.split('@')[0]} Inbox` : 'Agent Feeder')),
  ).trim();

  const defaultAutoEngage = kind === 'agent_mailbox' || kind === 'spoke_agent';
  const rawInterval = Number(input.engageIntervalHours ?? existing?.engageIntervalHours ?? 24);
  const engageIntervalHours = Number.isFinite(rawInterval)
    ? Math.min(720, Math.max(1, Math.round(rawInterval)))
    : 24;

  const record = {
    id,
    kind,
    name,
    mailbox,
    mailboxVerified: input.mailboxVerified !== undefined ? Boolean(input.mailboxVerified) : Boolean(existing?.mailboxVerified),
    agentName: String(input.agentName ?? existing?.agentName ?? ''),
    agentRole: String(input.agentRole ?? existing?.agentRole ?? ''),
    spokeProjectId: String(input.spokeProjectId ?? existing?.spokeProjectId ?? ''),
    driveId: String(input.driveId ?? existing?.driveId ?? ''),
    defaultCategory: normalizeCategory(input.defaultCategory || existing?.defaultCategory || name, 'general'),
    defaultLayer: normalizeLayer(input.defaultLayer || existing?.defaultLayer || (kind === 'agent_mailbox' || kind === 'spoke_agent' ? 'pulse' : 'core')),
    queryFilter: String(input.queryFilter ?? existing?.queryFilter ?? '-in:drafts -in:sent'),
    includeAttachments: input.includeAttachments !== undefined ? Boolean(input.includeAttachments) : (existing?.includeAttachments ?? true),
    autoPublish: Boolean(input.autoPublish ?? existing?.autoPublish ?? false),
    autoEngage: input.autoEngage !== undefined ? Boolean(input.autoEngage) : (existing?.autoEngage ?? defaultAutoEngage),
    engageIntervalHours,
    enabled: input.enabled !== undefined ? Boolean(input.enabled) : (existing?.enabled ?? true),
    lastSyncAt: existing?.lastSyncAt || null,
    lastIngestedCount: existing?.lastIngestedCount || 0,
    lastEngagedAt: input.lastEngagedAt !== undefined ? input.lastEngagedAt : (existing?.lastEngagedAt || null),
    lastEngagementId: input.lastEngagementId !== undefined ? input.lastEngagementId : (existing?.lastEngagementId || null),
    lastServedCount: input.lastServedCount !== undefined ? Number(input.lastServedCount) : Number(existing?.lastServedCount || 0),
    lastError: existing?.lastError || null,
    isSimulation: Boolean(input.isSimulation ?? existing?.isSimulation),
    createdBy: existing?.createdBy || actor?.email || 'system',
    createdAt: existing?.createdAt || nowIso,
    updatedAt: nowIso,
  };

  await ctx.db.write(`kb_feeders/${id}`, record);
  await recordAuditEvent(ctx, {
    traceId: newTraceId(),
    action: existing ? 'feeder.updated' : 'feeder.created',
    summary: `${existing ? 'Updated' : 'Registered'} ${kind} feeder ${name}${mailbox ? ` (${mailbox})` : (record.spokeProjectId ? ` (${record.spokeProjectId})` : '')} -> [${record.defaultLayer}/${record.defaultCategory}]`,
    actor,
    targetId: id,
    tags: ['FEEDER', kind, record.defaultLayer],
  });
  return { feeder: record };
}

export async function deleteFeeder(ctx, id, actor = {}) {
  const cur = await ctx.db.read(`kb_feeders/${id}`).catch(() => null);
  if (!cur) return null;
  await ctx.db.remove(`kb_feeders/${id}`);
  await recordAuditEvent(ctx, {
    traceId: newTraceId(),
    action: 'feeder.deleted',
    summary: `Removed feeder ${cur.name || id}`,
    actor,
    targetId: id,
  });
  return { deleted: true, id };
}
