// lib/kb/vanta-sync.mjs: Vanta Connector sync engine, credential lifecycle (via GCP Secret Manager),
// high-signal Markdown renderers, SHA-256 idempotency, lease locking, and Trusted Canon upsert.

import { newTraceId, recordAuditEvent } from '../desk-core/audit.mjs';
import {
  getCompanySource,
  sha256,
  stripBoilerplateForAbstract,
  upsertCompanySource,
} from '../desk-core/company-knowledge.mjs';
import { wakeParacleteAgent } from '../desk-core/paraclete-wake.mjs';
import { createSubmission } from './submissions.mjs';
import { createVantaClient, resolveVantaHost } from './vanta-client.mjs';

export const VANTA_FEEDER_ID = 'feeder_vanta';
export const VANTA_SECRET_ID = 'vanta-client-secret';
export const DEFAULT_CORE_INTERVAL_MINUTES = 360;
export const DEFAULT_PULSE_INTERVAL_MINUTES = 60;
export const SYNC_LEASE_MS = 10 * 60_000;

export const DEFAULT_VANTA_STREAMS = Object.freeze({
  policies: true,
  frameworks: true,
  vendors: true,
  documents: true,
  pulse: true,
});

const safeId = (raw) => String(raw || '').trim().replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80) || 'item';

export function maskClientId(clientId) {
  const s = String(clientId || '').trim();
  if (!s) return '';
  if (s.length <= 8) return `${s.slice(0, 2)}...${s.slice(-2)}`;
  return `${s.slice(0, 6)}...${s.slice(-4)}`;
}

export function extractVantaText(val) {
  if (val === null || val === undefined) return '';
  if (typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean') return String(val).trim();
  if (Array.isArray(val)) return val.map(extractVantaText).filter(Boolean).join(', ');
  if (typeof val === 'object') {
    return extractVantaText(val.displayName ?? val.name ?? val.label ?? val.title ?? val.value ?? val.slug ?? val.id ?? '');
  }
  return '';
}

export function categorizeVantaPolicy(policy = {}) {
  const classify = (text) => {
    const s = String(text || '').toLowerCase();
    if (!s.trim()) return '';
    if (/\b(?:privacy|gdpr|ccpa|dpa|data\s+retention|subprocessor|data\s+classification|data\s+destruction|pii)\b/.test(s)) return 'privacy';
    if (/\b(?:legal|terms|nda|acceptable\s+use|code\s+of\s+conduct|ethics|whistleblower|ftc|consent\s+order)\b/.test(s)) return 'legal';
    if (/\b(?:hr|human\s+resource|people|employee|onboard|offboard|asset|laptop|workstation|it\b|vendor|third-party|business\s+continuity|disaster\s+recovery|incident\s+response)\b/.test(s)) {
      return 'operations';
    }
    if (/\b(?:security|isms|infosec|cryptograph|encrypt|access\s+control|password|sdlc|risk\s+management|secure\s+development|physical\s+security|operations\s+security|key\s+management)\b/.test(s)) {
      return 'security';
    }
    return '';
  };

  return (
    classify(policy.name || policy.title || '')
    || classify(extractVantaText(policy.category))
    || classify(policy.description || '')
    || 'security'
  );
}

function pickOwnerEmail(obj = {}) {
  return String(
    obj.ownerEmail
    || obj.owner?.email
    || obj.securityOwnerEmail
    || obj.securityOwner?.email
    || obj.businessOwnerEmail
    || obj.businessOwner?.email
    || '',
  ).trim();
}

function normalizeStreams(raw = {}, base = DEFAULT_VANTA_STREAMS) {
  return {
    policies: raw.policies !== undefined ? Boolean(raw.policies) : Boolean(base.policies),
    frameworks: raw.frameworks !== undefined ? Boolean(raw.frameworks) : Boolean(base.frameworks),
    vendors: raw.vendors !== undefined ? Boolean(raw.vendors) : Boolean(base.vendors),
    documents: raw.documents !== undefined ? Boolean(raw.documents) : Boolean(base.documents),
    pulse: raw.pulse !== undefined ? Boolean(raw.pulse) : Boolean(base.pulse),
  };
}

function textFromSections(policy = {}) {
  const sections = Array.isArray(policy.sections) ? policy.sections : [];
  if (!sections.length) return '';
  return sections
    .map((s) => {
      const h = String(s.title || s.heading || s.name || '').trim();
      const b = String(s.content || s.text || s.body || '').trim();
      return [h ? `## ${h}` : '', b].filter(Boolean).join('\n');
    })
    .filter(Boolean)
    .join('\n\n');
}

/** Renders one Vanta policy as a searchable Core Canon Markdown source document. */
export function renderVantaPolicyDoc(policy = {}) {
  const pid = safeId(policy.id || policy.policyId || policy.slug || policy.name || policy.title);
  const title = String(policy.name || policy.title || `Vanta Policy ${pid}`).trim();
  const status = String(policy.status || 'approved').trim();
  const version = String(policy.version || policy.latestVersion?.version || '').trim();
  const approvedAt = String(policy.approvedAt || policy.lastApprovedAt || policy.updatedAt || '').trim();
  const ownerEmail = pickOwnerEmail(policy);
  const ownerName = String(policy.owner?.displayName || policy.owner?.name || '').trim();
  const frameworks = (Array.isArray(policy.frameworks) ? policy.frameworks : [])
    .map((f) => extractVantaText(f))
    .filter(Boolean);
  const webViewLink = String(policy.url || policy.webUrl || policy.vantaUrl || '').trim();
  const body = String(
    policy.content
    || policy.latestVersion?.content
    || policy.approvedVersion?.content
    || policy.body
    || textFromSections(policy)
    || policy.description
    || '',
  ).trim();

  const metaLines = [
    `- Source: Vanta Policy (${status}${version ? `, v${version}` : ''})`,
    approvedAt ? `- Approved / Updated: ${approvedAt}` : '',
    (ownerName || ownerEmail) ? `- Owner: ${[ownerName, ownerEmail].filter(Boolean).join(' · ')}` : '',
    frameworks.length ? `- Frameworks: ${frameworks.join(', ')}` : '',
    webViewLink ? `- Vanta URL: ${webViewLink}` : '',
  ].filter(Boolean);

  const markdown = [
    `# ${title}`,
    '',
    '## Policy Metadata',
    ...metaLines,
    '',
    '## Policy Content',
    body || '(Metadata-only record in Vanta; inspect linked policy in Vanta console.)',
  ].join('\n');

  const category = categorizeVantaPolicy(policy);
  return {
    id: `src_vanta_policy_${pid}`,
    kind: 'vanta_policy',
    knowledgeLayer: 'core',
    category,
    subcategory: 'vanta_policy',
    title: title.startsWith('Vanta') ? title : `${title}`,
    content: markdown,
    ownerEmail,
    departmentOwner: 'Security & Compliance (Vanta)',
    webViewLink,
    freshnessDays: 90,
    tags: [...new Set(['vanta', 'policy', ...frameworks.map((f) => f.toLowerCase())])],
    driveModifiedTime: approvedAt,
  };
}

/** Renders one Vanta framework + its mapped controls into a single posture source document. */
export function renderVantaFrameworkDoc(framework = {}, controls = []) {
  const fid = safeId(framework.id || framework.slug || framework.displayName || framework.name);
  const fwName = String(framework.displayName || framework.name || fid).trim();
  const description = String(framework.description || '').trim();
  const totalControls = Number(framework.numControlsTotal ?? framework.totalControlsCount ?? controls.length) || controls.length;
  const completedControls = Number(framework.numControlsCompleted ?? framework.controlsPassingCount ?? 0);
  const pct = framework.completionPercentage !== undefined
    ? `${Math.round(Number(framework.completionPercentage))}%`
    : (totalControls > 0 ? `${Math.round((completedControls / totalControls) * 100)}%` : 'N/A');

  const matched = controls.filter((c) => {
    const fws = Array.isArray(c.frameworks) ? c.frameworks : (Array.isArray(c.frameworkIds) ? c.frameworkIds : []);
    if (!fws.length) return true; // controls fetched directly via /v1/frameworks/{id}/controls
    return fws.some((f) => {
      const fVal = extractVantaText(f).toLowerCase();
      const fId = String(f?.id || '').toLowerCase();
      return fId === String(framework.id || '').toLowerCase()
        || fVal === String(framework.id || '').toLowerCase()
        || fVal === fwName.toLowerCase();
    });
  });

  const sorted = [...matched].sort((a, b) => String(a.name || a.title || a.id).localeCompare(String(b.name || b.title || b.id)));
  const controlLines = sorted.slice(0, 120).map((c) => {
    const cTitle = String(c.name || c.title || c.id || 'Control').trim();
    const cStatus = extractVantaText(c.status || c.completionStatus) || 'tracked';
    const owner = pickOwnerEmail(c) || String(c.owner?.displayName || '').trim();
    const dom = extractVantaText(c.domain || c.category);
    const parts = [cStatus, dom, owner ? `Owner: ${owner}` : ''].filter(Boolean);
    return `- **${cTitle}** (${parts.join(' · ')})`;
  });

  const markdown = [
    `# Vanta Compliance Posture: ${fwName}`,
    '',
    '## Framework Summary',
    `- Framework: ${fwName}`,
    `- Completion: ${pct} (${completedControls}/${totalControls} controls completed)`,
    ...(description ? [`- Overview: ${description}`] : []),
    '',
    `## Controls (${sorted.length} mapped)`,
    ...(controlLines.length ? controlLines : ['- Controls tracked directly inside Vanta under this framework.']),
  ].join('\n');

  return {
    id: `src_vanta_framework_${fid}`,
    kind: 'vanta_catalog',
    knowledgeLayer: 'core',
    category: 'security',
    subcategory: 'vanta_framework',
    title: `Vanta Compliance Posture: ${fwName}`,
    content: markdown,
    ownerEmail: '',
    departmentOwner: 'Security & Compliance (Vanta)',
    webViewLink: String(framework.url || '').trim(),
    freshnessDays: 60,
    tags: ['vanta', 'framework', 'controls', fwName.toLowerCase()],
  };
}

/** Renders all tracked third-party vendors and subprocessors into a Privacy Core source doc. */
export function renderVantaVendorsDoc(vendors = []) {
  const sorted = [...vendors].sort((a, b) => String(a.name || a.title || a.id).localeCompare(String(b.name || b.title || b.id)));
  const riskOrder = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'UNASSESSED'];
  const groups = new Map();
  for (const v of sorted) {
    const rawRisk = String(v.inherentRiskLevel || v.residualRiskLevel || v.riskLevel || 'UNASSESSED').toUpperCase();
    const bucket = riskOrder.includes(rawRisk) ? rawRisk : 'UNASSESSED';
    if (!groups.has(bucket)) groups.set(bucket, []);
    groups.get(bucket).push(v);
  }

  const sections = [];
  for (const bucket of riskOrder) {
    const list = groups.get(bucket);
    if (!list?.length) continue;
    sections.push(`## ${bucket} Risk Vendors (${list.length})`);
    for (const v of list) {
      const name = String(v.name || v.title || v.id || 'Vendor').trim();
      const cat = extractVantaText(v.category || v.vendorCategory);
      const status = extractVantaText(v.status || v.reviewStatus);
      const subprocessor = v.isSubprocessor === true ? 'Subprocessor' : '';
      const owner = pickOwnerEmail(v);
      const web = String(v.websiteUrl || v.url || '').trim();
      const meta = [subprocessor, cat, status, owner ? `Owner: ${owner}` : '', web].filter(Boolean).join(' | ');
      sections.push(`- **${name}**${meta ? ` — ${meta}` : ''}`);
    }
    sections.push('');
  }

  const markdown = [
    '# Vanta Subprocessor & Vendor Registry',
    '',
    `- Total Tracked Vendors: ${sorted.length}`,
    '',
    ...(sections.length ? sections : ['No monitored vendors returned by Vanta yet.']),
  ].join('\n').trim();

  return {
    id: 'src_vanta_vendors',
    kind: 'vanta_catalog',
    knowledgeLayer: 'core',
    category: 'privacy',
    subcategory: 'vanta_vendors',
    title: 'Vanta Subprocessor & Vendor Registry',
    content: markdown,
    ownerEmail: '',
    departmentOwner: 'Privacy & Third-Party Risk (Vanta)',
    webViewLink: '',
    freshnessDays: 90,
    tags: ['vanta', 'vendors', 'subprocessors', 'tprm'],
  };
}

/** Renders Vanta compliance evidence documents with status, expiry, and deep-link URLs. */
export function renderVantaDocumentsDoc(documents = []) {
  const sorted = [...documents].sort((a, b) => String(a.title || a.name || a.id).localeCompare(String(b.title || b.name || b.id)));
  const lines = sorted.map((d) => {
    const title = String(d.title || d.name || d.id || 'Evidence Document').trim();
    const status = String(d.status || d.uploadStatus || 'tracked').trim();
    const owner = pickOwnerEmail(d);
    const updated = String(d.updatedAt || d.uploadedAt || d.createdAt || '').slice(0, 10);
    const expires = String(d.expiresAt || d.expirationDate || '').slice(0, 10);
    const url = String(d.url || d.webUrl || '').trim();
    const meta = [status, owner ? `Owner: ${owner}` : '', updated ? `Updated: ${updated}` : '', expires ? `Expires: ${expires}` : '', url].filter(Boolean).join(' | ');
    return `- **${title}**${meta ? ` — ${meta}` : ''}`;
  });

  const markdown = [
    '# Vanta Compliance Evidence Catalog',
    '',
    `- Total Evidence Records: ${sorted.length}`,
    '',
    '## Evidence Artifacts & Deep Links',
    ...(lines.length ? lines : ['- No evidence documents returned by Vanta yet.']),
  ].join('\n');

  return {
    id: 'src_vanta_documents',
    kind: 'vanta_catalog',
    knowledgeLayer: 'core',
    category: 'security',
    subcategory: 'vanta_documents',
    title: 'Vanta Compliance Evidence Catalog',
    content: markdown,
    ownerEmail: '',
    departmentOwner: 'Security & Compliance (Vanta)',
    webViewLink: '',
    freshnessDays: 60,
    tags: ['vanta', 'evidence', 'documents'],
  };
}

/** Renders rolling Vanta Live Compliance Pulse (failing tests + high/critical vulnerabilities). */
export function renderVantaPulseDoc({ tests = [], vulnerabilities = [], vulnerabilitiesAvailable = true } = {}) {
  const failingTests = tests
    .filter((t) => {
      if (t.isDeactivated === true || t.deactivated === true) return false;
      const st = String(t.status || '').toUpperCase();
      return st && !['OK', 'PASS', 'PASSED', 'NOT_APPLICABLE', 'DISABLED', 'DEACTIVATED', 'IGNORED'].includes(st);
    })
    .sort((a, b) => String(a.name || a.title || a.id).localeCompare(String(b.name || b.title || b.id)));

  const seriousVulns = vulnerabilities
    .filter((v) => {
      const sev = String(v.severity || '').toUpperCase();
      return sev === 'CRITICAL' || sev === 'HIGH';
    })
    .sort((a, b) => {
      const sA = String(a.severity || '').toUpperCase() === 'CRITICAL' ? 0 : 1;
      const sB = String(b.severity || '').toUpperCase() === 'CRITICAL' ? 0 : 1;
      return sA - sB || String(a.name || a.cveId || a.id).localeCompare(String(b.name || b.cveId || b.id));
    });

  const criticalCount = seriousVulns.filter((v) => String(v.severity || '').toUpperCase() === 'CRITICAL').length;
  const highCount = seriousVulns.length - criticalCount;

  const testLines = failingTests.slice(0, 60).map((t) => {
    const name = String(t.name || t.title || t.id || 'Automated Test').trim();
    const st = extractVantaText(t.status) || 'NEEDS_ATTENTION';
    const cat = extractVantaText(t.category);
    const failingCount = Number(t.failingEntitiesCount ?? t.failingResourcesCount ?? 0);
    const meta = [st, cat, failingCount > 0 ? `${failingCount} failing entities` : ''].filter(Boolean).join(' | ');
    return `- **${name}** (${meta})`;
  });

  const vulnLines = seriousVulns.slice(0, 50).map((v) => {
    const name = String(v.name || v.cveId || v.title || v.id || 'Vulnerability').trim();
    const sev = String(v.severity || 'HIGH').toUpperCase();
    const pkg = String(v.packageName || v.assetName || '').trim();
    const due = String(v.remediateByDate || v.dueDate || '').slice(0, 10);
    const meta = [sev, pkg, due ? `SLA due: ${due}` : ''].filter(Boolean).join(' | ');
    return `- **${name}** (${meta})`;
  });

  const markdown = [
    '# Vanta Live Compliance Pulse',
    '',
    `- Monitored Tests Checked: ${tests.length} | Attention Needed: ${failingTests.length}`,
    vulnerabilitiesAvailable
      ? `- Critical / High Open Vulnerabilities: ${criticalCount} Critical, ${highCount} High (total loaded: ${vulnerabilities.length})`
      : '- Vulnerabilities stream: not enabled on current Vanta API plan/scopes.',
    '',
    `## Tests Requiring Attention (${failingTests.length})`,
    ...(testLines.length ? testLines : ['- All monitored automated tests are passing cleanly.']),
    '',
    `## High & Critical Vulnerabilities (${seriousVulns.length})`,
    ...(vulnerabilitiesAvailable
      ? (vulnLines.length ? vulnLines : ['- Zero high or critical vulnerabilities open.'])
      : ['- Skipped (endpoint unavailable on current Vanta tier).']),
  ].join('\n');

  return {
    id: 'src_vanta_pulse',
    kind: 'vanta_pulse',
    knowledgeLayer: 'pulse',
    category: 'security',
    subcategory: 'vanta_pulse',
    title: 'Vanta Live Compliance Pulse',
    content: markdown,
    ownerEmail: '',
    departmentOwner: 'Security & Compliance (Vanta)',
    webViewLink: '',
    freshnessDays: 7,
    tags: ['vanta', 'pulse', 'compliance-monitoring'],
  };
}

function stripPrivateFields(record) {
  if (!record) {
    return {
      connected: false,
      id: VANTA_FEEDER_ID,
      kind: 'vanta_connector',
      enabled: false,
      region: 'commercial',
      clientIdHint: '',
      autoPublish: true,
      streams: { ...DEFAULT_VANTA_STREAMS },
      streamStatus: {},
      coreIntervalMinutes: DEFAULT_CORE_INTERVAL_MINUTES,
      pulseIntervalMinutes: DEFAULT_PULSE_INTERVAL_MINUTES,
      lastSyncAt: null,
      lastCoreSyncAt: null,
      lastPulseSyncAt: null,
      lastSummary: null,
      lastError: null,
      syncInProgress: false,
    };
  }
  const { clientId: _c, syncLeaseUntil, ...safe } = record;
  const leaseMs = Date.parse(syncLeaseUntil || '');
  return {
    connected: true,
    ...safe,
    streams: normalizeStreams(record.streams),
    streamStatus: record.streamStatus || {},
    autoPublish: record.autoPublish !== false,
    coreIntervalMinutes: Number(record.coreIntervalMinutes) || DEFAULT_CORE_INTERVAL_MINUTES,
    pulseIntervalMinutes: Number(record.pulseIntervalMinutes) || DEFAULT_PULSE_INTERVAL_MINUTES,
    syncInProgress: Number.isFinite(leaseMs) && leaseMs > Date.now(),
  };
}

/** Returns public Vanta Connector status without exposing secrets. */
export async function getVantaStatus(ctx) {
  const doc = await ctx.db.read(`kb_feeders/${VANTA_FEEDER_ID}`).catch(() => null);
  return stripPrivateFields(doc);
}

/** Validates credentials against Vanta, stores secret in Secret Manager, persists feeder, and runs initial sync. */
export async function connectVanta(ctx, input = {}, actor = {}) {
  const clientId = String(input.clientId || '').trim();
  const clientSecret = String(input.clientSecret || '').trim();
  if (!clientId || !clientSecret) {
    throw Object.assign(new Error('Vanta Client ID and Client Secret are required'), { status: 400 });
  }
  if (!ctx.secrets) {
    throw Object.assign(new Error('Secret Manager client is unavailable'), { status: 500 });
  }

  const region = String(input.region || '').trim().toLowerCase() === 'gov' ? 'gov' : 'commercial';
  const streams = normalizeStreams(input.streams || {}, DEFAULT_VANTA_STREAMS);
  const autoPublish = input.autoPublish !== undefined ? Boolean(input.autoPublish) : true;
  const factory = ctx.createVantaClient || createVantaClient;
  const client = factory({ clientId, clientSecret, region, fetch: ctx.fetch });

  const probe = await client.probeStreams();
  await ctx.secrets.putSecretValue(VANTA_SECRET_ID, clientSecret);

  const nowIso = new Date(ctx.now()).toISOString();
  const existing = await ctx.db.read(`kb_feeders/${VANTA_FEEDER_ID}`).catch(() => null);
  const record = {
    id: VANTA_FEEDER_ID,
    kind: 'vanta_connector',
    name: 'Vanta Compliance Hub',
    region,
    host: resolveVantaHost(region),
    clientId,
    clientIdHint: maskClientId(clientId),
    secretId: VANTA_SECRET_ID,
    defaultCategory: 'security',
    defaultLayer: 'core',
    autoPublish,
    enabled: true,
    streams,
    streamStatus: probe.streams || {},
    coreIntervalMinutes: Number(input.coreIntervalMinutes) || DEFAULT_CORE_INTERVAL_MINUTES,
    pulseIntervalMinutes: Number(input.pulseIntervalMinutes) || DEFAULT_PULSE_INTERVAL_MINUTES,
    lastSyncAt: existing?.lastSyncAt || null,
    lastCoreSyncAt: existing?.lastCoreSyncAt || null,
    lastPulseSyncAt: existing?.lastPulseSyncAt || null,
    lastIngestedCount: existing?.lastIngestedCount || 0,
    lastSummary: existing?.lastSummary || null,
    lastError: null,
    syncLeaseUntil: '',
    createdBy: existing?.createdBy || actor?.email || 'system',
    createdAt: existing?.createdAt || nowIso,
    updatedAt: nowIso,
  };
  await ctx.db.write(`kb_feeders/${VANTA_FEEDER_ID}`, record);

  await recordAuditEvent(ctx, {
    traceId: newTraceId(),
    action: 'connector.vanta.connected',
    summary: `Connected Vanta Connector (${record.clientIdHint}, autoPublish=${autoPublish})`,
    actor,
    targetId: VANTA_FEEDER_ID,
    tags: ['CONNECTOR', 'VANTA'],
  });

  let syncResult = null;
  try {
    syncResult = await syncVantaConnector(ctx, { force: true, actor });
  } catch (err) {
    await ctx.db.write(`kb_feeders/${VANTA_FEEDER_ID}`, {
      ...record,
      lastError: err.message,
      updatedAt: new Date(ctx.now()).toISOString(),
    });
    syncResult = { ok: false, error: err.message };
  }

  return {
    connected: true,
    probe,
    sync: syncResult,
    status: await getVantaStatus(ctx),
  };
}

/** Updates stream toggles, cadence, enabled state, or Trusted Canon auto-publish mode. */
export async function updateVantaSettings(ctx, patch = {}, actor = {}) {
  const existing = await ctx.db.read(`kb_feeders/${VANTA_FEEDER_ID}`).catch(() => null);
  if (!existing) {
    throw Object.assign(new Error('Vanta Connector is not configured'), { status: 404 });
  }
  const next = {
    ...existing,
    enabled: patch.enabled !== undefined ? Boolean(patch.enabled) : existing.enabled,
    autoPublish: patch.autoPublish !== undefined ? Boolean(patch.autoPublish) : (existing.autoPublish !== false),
    streams: patch.streams ? normalizeStreams(patch.streams, normalizeStreams(existing.streams)) : normalizeStreams(existing.streams),
    coreIntervalMinutes: patch.coreIntervalMinutes !== undefined
      ? Math.max(30, Number(patch.coreIntervalMinutes) || DEFAULT_CORE_INTERVAL_MINUTES)
      : (existing.coreIntervalMinutes || DEFAULT_CORE_INTERVAL_MINUTES),
    pulseIntervalMinutes: patch.pulseIntervalMinutes !== undefined
      ? Math.max(15, Number(patch.pulseIntervalMinutes) || DEFAULT_PULSE_INTERVAL_MINUTES)
      : (existing.pulseIntervalMinutes || DEFAULT_PULSE_INTERVAL_MINUTES),
    updatedAt: new Date(ctx.now()).toISOString(),
  };
  await ctx.db.write(`kb_feeders/${VANTA_FEEDER_ID}`, next);
  await recordAuditEvent(ctx, {
    traceId: newTraceId(),
    action: 'connector.vanta.updated',
    summary: `Updated Vanta Connector settings (enabled=${next.enabled}, autoPublish=${next.autoPublish})`,
    actor,
    targetId: VANTA_FEEDER_ID,
    tags: ['CONNECTOR', 'VANTA'],
  });
  return { status: stripPrivateFields(next) };
}

/** Deletes the stored Vanta Secret Manager secret and removes the feeder configuration. */
export async function disconnectVanta(ctx, actor = {}) {
  if (ctx.secrets) {
    await ctx.secrets.deleteSecret(VANTA_SECRET_ID);
  }
  await ctx.db.remove(`kb_feeders/${VANTA_FEEDER_ID}`).catch(() => {});
  await recordAuditEvent(ctx, {
    traceId: newTraceId(),
    action: 'connector.vanta.disconnected',
    summary: 'Disconnected Vanta Connector and deleted secret',
    actor,
    targetId: VANTA_FEEDER_ID,
    tags: ['CONNECTOR', 'VANTA'],
  });
  return { disconnected: true, status: stripPrivateFields(null) };
}

/**
 * Syncs enabled Vanta streams into Company Knowledge (or review submissions when autoPublish=false).
 * Uses a Firestore lease lock so cron reconciles and manual syncs never race Vanta's single-token limit.
 */
export async function syncVantaConnector(ctx, { force = false, actor = { type: 'system', email: 'cron@knowledge-desk', role: 'admin' } } = {}) {
  const existing = await ctx.db.read(`kb_feeders/${VANTA_FEEDER_ID}`).catch(() => null);
  if (!existing) return { skipped: true, reason: 'not_configured' };
  if (existing.enabled === false && !force) return { skipped: true, reason: 'disabled' };

  const nowMs = ctx.now();
  const nowIso = new Date(nowMs).toISOString();
  const leaseMs = Date.parse(existing.syncLeaseUntil || '');
  if (Number.isFinite(leaseMs) && leaseMs > nowMs) {
    return { skipped: true, reason: 'sync_in_progress' };
  }

  const streams = normalizeStreams(existing.streams);
  const coreIntervalMs = (Number(existing.coreIntervalMinutes) || DEFAULT_CORE_INTERVAL_MINUTES) * 60_000;
  const pulseIntervalMs = (Number(existing.pulseIntervalMinutes) || DEFAULT_PULSE_INTERVAL_MINUTES) * 60_000;

  const coreWanted = streams.policies || streams.frameworks || streams.vendors || streams.documents;
  const lastCoreMs = Date.parse(existing.lastCoreSyncAt || '');
  const runCore = coreWanted && (force || !Number.isFinite(lastCoreMs) || (nowMs - lastCoreMs) >= coreIntervalMs);

  const lastPulseMs = Date.parse(existing.lastPulseSyncAt || '');
  const runPulse = streams.pulse && (force || !Number.isFinite(lastPulseMs) || (nowMs - lastPulseMs) >= pulseIntervalMs);

  if (!runCore && !runPulse) {
    return { skipped: true, reason: 'not_due' };
  }

  const clientSecret = ctx.secrets ? await ctx.secrets.getSecretValue(existing.secretId || VANTA_SECRET_ID) : null;
  if (!clientSecret) {
    const errMsg = 'Vanta client secret missing in Secret Manager; reconnect Vanta to restore sync.';
    await ctx.db.write(`kb_feeders/${VANTA_FEEDER_ID}`, { ...existing, lastError: errMsg, updatedAt: nowIso });
    return { skipped: true, reason: 'missing_secret', error: errMsg };
  }

  // Acquire exclusive lease before touching Vanta OAuth
  await ctx.db.write(`kb_feeders/${VANTA_FEEDER_ID}`, {
    ...existing,
    syncLeaseUntil: new Date(nowMs + SYNC_LEASE_MS).toISOString(),
    updatedAt: nowIso,
  });

  const streamStatus = { ...(existing.streamStatus || {}) };
  const stats = {
    ok: true,
    syncedAt: nowIso,
    runCore,
    runPulse,
    published: 0,
    updated: 0,
    staged: 0,
    unchanged: 0,
    coreDocs: 0,
    pulseDocs: 0,
    unavailableStreams: [],
  };
  const updatedExistingCore = [];
  const autoPublish = existing.autoPublish !== false;

  try {
    const factory = ctx.createVantaClient || createVantaClient;
    const client = factory({
      clientId: existing.clientId,
      clientSecret,
      region: existing.region || 'commercial',
      fetch: ctx.fetch,
    });

    const docsToProcess = [];

    if (runCore) {
      if (streams.policies) {
        const res = await client.listPolicies();
        streamStatus.policies = { available: res.ok, unavailable: res.unavailable, status: res.status, count: res.items.length };
        if (res.unavailable) stats.unavailableStreams.push('policies');
        else {
          const enriched = [];
          for (let i = 0; i < res.items.length; i += 4) {
            const batch = res.items.slice(i, i + 4);
            const resolved = await Promise.all(batch.map(async (p) => {
              const existingText = String(p.content || p.latestVersion?.content || p.description || '').trim();
              if (existingText.length < 400 && typeof client.getPolicy === 'function' && p.id) {
                const det = await client.getPolicy(p.id).catch(() => null);
                if (det?.ok && det.item && typeof det.item === 'object') {
                  return { ...p, ...det.item };
                }
              }
              return p;
            }));
            enriched.push(...resolved);
          }
          for (const p of enriched) docsToProcess.push(renderVantaPolicyDoc(p));
        }
      }

      if (streams.frameworks) {
        const fwRes = await client.listFrameworks();
        let totalControls = 0;
        let fallbackControls = null;
        if (fwRes.unavailable) {
          streamStatus.frameworks = { available: false, unavailable: true, status: fwRes.status, count: 0, controlsCount: 0 };
          stats.unavailableStreams.push('frameworks');
        } else {
          for (const fw of fwRes.items) {
            let mapped = [];
            if (typeof client.listFrameworkControls === 'function' && fw.id) {
              const fwCtrls = await client.listFrameworkControls(fw.id).catch(() => null);
              if (fwCtrls?.ok && fwCtrls.items.length > 0) {
                mapped = fwCtrls.items;
              }
            }
            if (mapped.length === 0) {
              if (!fallbackControls) {
                const ctrlRes = await client.listControls().catch(() => ({ items: [] }));
                fallbackControls = ctrlRes.items || [];
              }
              mapped = fallbackControls;
            }
            totalControls += mapped.length;
            docsToProcess.push(renderVantaFrameworkDoc(fw, mapped));
          }
          streamStatus.frameworks = {
            available: fwRes.ok,
            unavailable: fwRes.unavailable,
            status: fwRes.status,
            count: fwRes.items.length,
            controlsCount: totalControls,
          };
        }
      }

      if (streams.vendors) {
        const res = await client.listVendors();
        streamStatus.vendors = { available: res.ok, unavailable: res.unavailable, status: res.status, count: res.items.length };
        if (res.unavailable) stats.unavailableStreams.push('vendors');
        else docsToProcess.push(renderVantaVendorsDoc(res.items));
      }

      if (streams.documents) {
        const res = await client.listDocuments();
        streamStatus.documents = { available: res.ok, unavailable: res.unavailable, status: res.status, count: res.items.length };
        if (res.unavailable) stats.unavailableStreams.push('documents');
        else docsToProcess.push(renderVantaDocumentsDoc(res.items));
      }
    }

    if (runPulse) {
      const testsRes = await client.listTests();
      let vulnsRes = { ok: false, unavailable: false, status: 200, items: [] };
      try {
        const [critRes, highRes] = await Promise.all([
          client.listVulnerabilities({ query: { severity: 'CRITICAL' }, maxPages: 10 }),
          client.listVulnerabilities({ query: { severity: 'HIGH' }, maxPages: 10 }),
        ]);
        if (critRes.unavailable && highRes.unavailable) {
          vulnsRes = critRes;
        } else {
          const seenV = new Map();
          for (const v of [...(critRes.items || []), ...(highRes.items || [])]) {
            const vid = v.id || `${v.name || ''}:${v.assetName || ''}`;
            if (!seenV.has(vid)) seenV.set(vid, v);
          }
          vulnsRes = { ok: true, unavailable: false, status: 200, items: [...seenV.values()] };
        }
      } catch {
        vulnsRes = await client.listVulnerabilities({ maxPages: 10 }).catch(() => ({ ok: false, unavailable: true, status: 502, items: [] }));
      }
      streamStatus.pulse = {
        available: testsRes.ok,
        unavailable: testsRes.unavailable,
        status: testsRes.status,
        count: testsRes.items.length,
        vulnerabilitiesCount: vulnsRes.items.length,
        vulnerabilitiesAvailable: !vulnsRes.unavailable,
      };
      if (testsRes.unavailable && vulnsRes.unavailable) {
        stats.unavailableStreams.push('pulse');
      } else {
        docsToProcess.push(renderVantaPulseDoc({
          tests: testsRes.items,
          vulnerabilities: vulnsRes.items,
          vulnerabilitiesAvailable: !vulnsRes.unavailable,
        }));
      }
    }

    for (const doc of docsToProcess) {
      const nextHash = sha256(stripBoilerplateForAbstract(doc.content));
      const cur = await getCompanySource(ctx, doc.id).catch(() => null);
      const contentUnchanged = Boolean(cur && cur.sha256 === nextHash);
      const metaChanged = Boolean(cur && (cur.category !== doc.category || cur.title !== doc.title));
      if (contentUnchanged && !metaChanged) {
        stats.unchanged += 1;
        continue;
      }

      if (doc.knowledgeLayer === 'pulse') stats.pulseDocs += 1;
      else stats.coreDocs += 1;

      if (autoPublish) {
        await upsertCompanySource(ctx, {
          ...doc,
          originType: 'vanta_connector',
          feederId: VANTA_FEEDER_ID,
          syncedBy: 'vanta-connector',
          syncedAt: nowIso,
          verifiedAt: nowIso,
        });
        if (cur) {
          stats.updated += 1;
          if (doc.knowledgeLayer === 'core' && !contentUnchanged) updatedExistingCore.push(doc);
        } else {
          stats.published += 1;
        }
      } else {
        await createSubmission(ctx, {
          kind: 'source_doc',
          originApp: 'vanta_connector',
          feederId: VANTA_FEEDER_ID,
          sourceMatterRef: `vanta:${doc.id}:${nextHash.slice(0, 12)}`,
          rawPayload: {
            title: doc.title,
            category: doc.category,
            knowledgeLayer: doc.knowledgeLayer,
            ownerEmail: doc.ownerEmail,
            departmentOwner: doc.departmentOwner,
            contentPreview: doc.content,
            sourceId: doc.id,
          },
        }, actor);
        stats.staged += 1;
      }
    }

    if (updatedExistingCore.length > 0) {
      const titles = updatedExistingCore.slice(0, 8).map((d) => `- ${d.title} (${d.id})`).join('\n');
      await wakeParacleteAgent(ctx, {
        eventKey: `vanta_drift_${sha256(titles + nowIso.slice(0, 13)).slice(0, 10)}`,
        title: `Vanta Core Canon Updated (${updatedExistingCore.length} doc${updatedExistingCore.length === 1 ? '' : 's'})`,
        entityId: updatedExistingCore[0].id,
        portalPath: '/knowledge',
        summaryLine: `${updatedExistingCore.length} Vanta policy/compliance doc(s) changed; verify precedent alignment`,
        instruction: `Vanta synced updates to existing Trusted Core Canon source document(s):\n${titles}\nCheck whether any active company_precedents conflict with the updated Vanta text, and open kb_contradictions + resolve_contradiction cards if drift is found.`,
        meta: {
          connector: 'vanta',
          updated_source_ids: updatedExistingCore.map((d) => d.id),
        },
      }).catch(() => {});
    }

    const updatedRecord = {
      ...existing,
      streamStatus,
      lastSyncAt: nowIso,
      lastCoreSyncAt: runCore ? nowIso : (existing.lastCoreSyncAt || null),
      lastPulseSyncAt: runPulse ? nowIso : (existing.lastPulseSyncAt || null),
      lastIngestedCount: stats.published + stats.updated + stats.staged,
      lastSummary: stats,
      lastError: null,
      syncLeaseUntil: '',
      updatedAt: nowIso,
    };
    await ctx.db.write(`kb_feeders/${VANTA_FEEDER_ID}`, updatedRecord);

    await recordAuditEvent(ctx, {
      traceId: newTraceId(),
      action: 'connector.vanta.synced',
      summary: `Vanta sync finished: published=${stats.published}, updated=${stats.updated}, staged=${stats.staged}, unchanged=${stats.unchanged}`,
      actor,
      targetId: VANTA_FEEDER_ID,
      tags: ['CONNECTOR', 'VANTA'],
    });

    return stats;
  } catch (err) {
    const finishIso = new Date(ctx.now()).toISOString();
    await ctx.db.write(`kb_feeders/${VANTA_FEEDER_ID}`, {
      ...existing,
      streamStatus,
      lastError: err.message,
      syncLeaseUntil: '',
      updatedAt: finishIso,
    }).catch(() => {});
    throw err;
  }
}
