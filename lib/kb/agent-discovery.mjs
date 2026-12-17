// lib/kb/agent-discovery.mjs: Automatic read-only discovery of sibling Paraclete agents
// across the GCP organization (`labels.paraclete:*`), Workspace domain mailbox verification,
// cached `kb_discovered_agents` state, and 1-Click connection into `kb_feeders`.

import { createFirestoreClient, getGcpAccessToken } from '../desk-core/firestore.mjs';
import { normalizeCategory, normalizeLayer } from '../desk-core/company-knowledge.mjs';
import { listFeeders, sanitizeEmail, upsertFeeder } from './feeders.mjs';

export const ROLE_FEEDER_DEFAULTS = Object.freeze({
  'legal-advisor': { category: 'legal', layer: 'pulse', rolePrefix: 'legal' },
  'support-specialist': { category: 'customer', layer: 'pulse', rolePrefix: 'support' },
  'executive-assistant': { category: 'strategy', layer: 'pulse', rolePrefix: 'exec' },
  'devops-engineer': { category: 'operations', layer: 'pulse', rolePrefix: 'ops' },
  'security-engineer': { category: 'security', layer: 'pulse', rolePrefix: 'security' },
  'product-manager': { category: 'product', layer: 'pulse', rolePrefix: 'product' },
  'finance-analyst': { category: 'finance', layer: 'pulse', rolePrefix: 'finance' },
  'knowledge-curator': { category: 'general', layer: 'core', rolePrefix: 'knowledge' },
});

export function formatRoleLabel(role = '') {
  const clean = String(role || '').trim();
  if (!clean) return 'Paraclete Agent';
  return clean
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

function defaultAgentSettings(role = '') {
  return ROLE_FEEDER_DEFAULTS[String(role || '').trim().toLowerCase()] || {
    category: 'general',
    layer: 'pulse',
    rolePrefix: '',
  };
}

function cleanDisplayName(rawName, projectId) {
  let s = String(rawName || '').trim();
  if (/^paraclete[\s-]+/i.test(s)) {
    s = s.replace(/^paraclete[\s-]+/i, '').trim();
  }
  if (!s && projectId) {
    const first = String(projectId).replace(/^paraclete-/i, '').split('-')[0] || projectId;
    s = first.charAt(0).toUpperCase() + first.slice(1);
  }
  return s || projectId || 'Agent';
}

function buildMailboxCandidates(agentName, agentRole, projectId, domain) {
  if (!domain || /^example\.(com|org|net)$/i.test(domain)) return [];
  const nameSlug = String(agentName || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const projSlug = String(projectId || '')
    .trim()
    .toLowerCase()
    .replace(/^paraclete-/, '')
    .split('-')[0]
    .replace(/[^a-z0-9]/g, '');
  const rolePrefix = defaultAgentSettings(agentRole).rolePrefix || String(agentRole || '').split('-')[0].replace(/[^a-z0-9]/g, '');

  const out = [];
  if (rolePrefix && nameSlug) out.push(`${rolePrefix}-agent-${nameSlug}@${domain}`);
  if (nameSlug) out.push(`${nameSlug}@${domain}`);
  if (projSlug && projSlug !== nameSlug) out.push(`${projSlug}@${domain}`);
  return [...new Set(out)].slice(0, 3);
}

async function searchCrmParacleteProjects(ctx, accessToken) {
  if (!accessToken) return [];
  const url = `https://cloudresourcemanager.googleapis.com/v3/projects:search?query=${encodeURIComponent('labels.paraclete:*')}&pageSize=100`;
  const res = await ctx.fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) return [];
  const json = await res.json();
  return Array.isArray(json?.projects) ? json.projects : [];
}

async function readSiblingFirestoreMeta(ctx, projectId, accessToken) {
  if (!projectId || !accessToken) return {};
  const siblingDb = createFirestoreClient({
    projectId,
    databaseId: '(default)',
    getToken: () => Promise.resolve(accessToken),
    fetch: ctx.fetch,
  });
  const [instanceDoc, wsDoc] = await Promise.all([
    siblingDb.read('agent/instance').catch(() => null),
    siblingDb.read('config/workspace_account').catch(() => null),
  ]);
  return {
    agentName: String(instanceDoc?.agent_name || '').trim(),
    agentRole: String(instanceDoc?.role || '').trim(),
    mailbox: sanitizeEmail(wsDoc?.account || ''),
  };
}

export async function discoverParacleteAgents(ctx, { refresh = false, probeMailboxes = true } = {}) {
  const [feeders, cachedDocs, orgSettings] = await Promise.all([
    listFeeders(ctx).catch(() => []),
    ctx.db.listCollection('kb_discovered_agents', { pageSize: 200 }).catch(() => []),
    ctx.db.read('org_settings/default').catch(() => null),
  ]);

  const hostProject = String(ctx.config?.projectId || '').trim();
  const byProject = new Map();
  const upsertEntry = (projectId, patch = {}) => {
    const pid = String(projectId || '').trim();
    if (!pid || pid === hostProject) return;
    const prev = byProject.get(pid) || {
      projectId: pid,
      agentName: '',
      agentRole: '',
      mailbox: '',
      mailboxVerified: false,
      defaultCategory: 'general',
      defaultLayer: 'pulse',
      source: 'cache',
      isSimulation: false,
      discoveredAt: null,
      probedAt: null,
    };
    byProject.set(pid, { ...prev, ...patch, projectId: pid });
  };

  for (const doc of cachedDocs) {
    const pid = String(doc.projectId || doc.id?.replace(/^agent_/, '') || '').trim();
    if (!pid || pid === hostProject) continue;
    upsertEntry(pid, {
      agentName: String(doc.agentName || ''),
      agentRole: String(doc.agentRole || ''),
      mailbox: sanitizeEmail(doc.mailbox || ''),
      mailboxVerified: Boolean(doc.mailboxVerified),
      defaultCategory: normalizeCategory(doc.defaultCategory || doc.agentRole, 'general'),
      defaultLayer: normalizeLayer(doc.defaultLayer || 'pulse', 'pulse'),
      source: doc.source || 'cache',
      isSimulation: Boolean(doc.isSimulation),
      discoveredAt: doc.discoveredAt || doc.updatedAt || null,
      probedAt: doc.probedAt || null,
    });
  }

  for (const spoke of orgSettings?.allowedSpokeProjects || []) {
    upsertEntry(spoke, { source: 'org_settings' });
  }

  // Fast cache-only read when cached discovery exists and explicit refresh was not requested
  if (!refresh && cachedDocs.length > 0) {
    const cachedResults = [...byProject.entries()].map(([pid, entry]) => {
      const safeId = `agent_${pid.replace(/[^A-Za-z0-9_-]/g, '_')}`;
      const agentName = cleanDisplayName(entry.agentName, pid);
      const defaults = defaultAgentSettings(entry.agentRole);
      const mailbox = sanitizeEmail(entry.mailbox || '');
      const matchedFeeder = feeders.find((f) => (
        (f.spokeProjectId && f.spokeProjectId === pid)
        || (mailbox && f.mailbox && sanitizeEmail(f.mailbox) === mailbox)
      ));
      return {
        id: safeId,
        projectId: pid,
        agentName,
        agentRole: entry.agentRole || '',
        roleLabel: formatRoleLabel(entry.agentRole),
        mailbox,
        mailboxVerified: Boolean(entry.mailboxVerified),
        defaultCategory: entry.defaultCategory && entry.defaultCategory !== 'general'
          ? entry.defaultCategory
          : defaults.category,
        defaultLayer: entry.defaultLayer || defaults.layer,
        source: entry.source || 'cache',
        isSimulation: Boolean(entry.isSimulation),
        discoveredAt: entry.discoveredAt || null,
        probedAt: entry.probedAt || null,
        connected: Boolean(matchedFeeder),
        feederId: matchedFeeder?.id || null,
        feederKind: matchedFeeder?.kind || null,
        feederEnabled: matchedFeeder?.enabled ?? false,
        lastSyncAt: matchedFeeder?.lastSyncAt || null,
        lastIngestedCount: matchedFeeder?.lastIngestedCount ?? 0,
      };
    });
    cachedResults.sort((a, b) => {
      if (a.connected !== b.connected) return a.connected ? 1 : -1;
      return String(a.agentName).localeCompare(String(b.agentName));
    });
    return {
      agents: cachedResults,
      connectedCount: cachedResults.filter((a) => a.connected).length,
      availableCount: cachedResults.length,
    };
  }

  const [hostWs, recentSubs] = await Promise.all([
    ctx.defaultDb.read('config/workspace_account').catch(() => null),
    ctx.db.listCollection('kb_submissions', { pageSize: 100 }).catch(() => []),
  ]);
  const hostAccount = sanitizeEmail(hostWs?.account || orgSettings?.inboxAddress || '');
  const hostDomain = hostAccount.includes('@') ? hostAccount.split('@')[1] : '';
  const validDomain = hostDomain && !/^example\.(com|org|net)$/i.test(hostDomain) ? hostDomain : '';

  for (const sub of recentSubs) {
    const pid = String(sub.spokeProjectId || sub.rawPayload?.spokeProjectId || '').trim();
    if (pid && pid !== hostProject) {
      upsertEntry(pid, {
        agentName: String(sub.submittedBy?.displayName || sub.rawPayload?.originAgent || ''),
        agentRole: String(sub.rawPayload?.agentRole || ''),
        source: 'submission',
        isSimulation: Boolean(sub.isSimulation),
      });
    }
  }

  let gcpToken = '';
  try {
    gcpToken = ctx.getGcpToken
      ? await ctx.getGcpToken()
      : await getGcpAccessToken({ fetch: ctx.fetch, now: ctx.now });
  } catch {
    gcpToken = '';
  }

  const crmProjects = gcpToken ? await searchCrmParacleteProjects(ctx, gcpToken).catch(() => []) : [];
  for (const proj of crmProjects) {
    if (proj.lifecycleState && proj.lifecycleState !== 'ACTIVE') continue;
    const pid = String(proj.projectId || '').trim();
    if (!pid || pid === hostProject) continue;
    const labelRole = String(proj.labels?.paraclete || '').trim();
    const existing = byProject.get(pid);
    upsertEntry(pid, {
      agentRole: existing?.agentRole || labelRole,
      agentName: existing?.agentName || cleanDisplayName(proj.displayName, pid),
      source: 'crm',
    });
  }

  const nowMs = ctx.now();
  const nowIso = new Date(nowMs).toISOString();

  const results = await Promise.all([...byProject.entries()].map(async ([pid, entry]) => {
    let {
      agentName,
      agentRole,
      mailbox,
      mailboxVerified,
      probedAt,
      source,
      isSimulation,
      discoveredAt,
    } = entry;

    const shouldReadSibling = refresh || (!isSimulation && (!agentName || !mailbox));
    if (shouldReadSibling && gcpToken && !isSimulation) {
      const meta = await readSiblingFirestoreMeta(ctx, pid, gcpToken).catch(() => ({}));
      if (meta.agentName) agentName = meta.agentName;
      if (meta.agentRole) agentRole = meta.agentRole;
      if (meta.mailbox) mailbox = meta.mailbox;
    }

    agentName = cleanDisplayName(agentName, pid);
    const defaults = defaultAgentSettings(agentRole);

    const cachedFresh = !refresh && probedAt && (nowMs - Date.parse(probedAt)) < 6 * 3600 * 1000;
    if (probeMailboxes && !isSimulation && ctx.workspace?.getGmailProfile) {
      if (mailbox && (!mailboxVerified || refresh)) {
        try {
          const prof = await ctx.workspace.getGmailProfile(mailbox);
          mailbox = sanitizeEmail(prof?.emailAddress || mailbox);
          mailboxVerified = true;
          probedAt = nowIso;
        } catch {
          mailboxVerified = false;
          probedAt = nowIso;
        }
      } else if (!mailbox && validDomain && !cachedFresh) {
        const candidates = buildMailboxCandidates(agentName, agentRole, pid, validDomain);
        for (const cand of candidates) {
          try {
            const prof = await ctx.workspace.getGmailProfile(cand);
            mailbox = sanitizeEmail(prof?.emailAddress || cand);
            mailboxVerified = true;
            break;
          } catch {
            // candidate mailbox does not exist or is not delegated
          }
        }
        probedAt = nowIso;
      }
    }

    const safeId = `agent_${pid.replace(/[^A-Za-z0-9_-]/g, '_')}`;
    const cacheDoc = {
      id: safeId,
      projectId: pid,
      agentName,
      agentRole,
      roleLabel: formatRoleLabel(agentRole),
      mailbox,
      mailboxVerified: Boolean(mailboxVerified),
      defaultCategory: entry.defaultCategory && entry.defaultCategory !== 'general'
        ? entry.defaultCategory
        : defaults.category,
      defaultLayer: entry.defaultLayer || defaults.layer,
      source,
      isSimulation: Boolean(isSimulation),
      discoveredAt: discoveredAt || nowIso,
      probedAt: probedAt || null,
      updatedAt: nowIso,
    };

    if (!isSimulation) {
      await ctx.db.write(`kb_discovered_agents/${safeId}`, cacheDoc).catch(() => {});
    }

    const matchedFeeder = feeders.find((f) => (
      (f.spokeProjectId && f.spokeProjectId === pid)
      || (mailbox && f.mailbox && sanitizeEmail(f.mailbox) === mailbox)
    ));

    return {
      ...cacheDoc,
      connected: Boolean(matchedFeeder),
      feederId: matchedFeeder?.id || null,
      feederKind: matchedFeeder?.kind || null,
      feederEnabled: matchedFeeder?.enabled ?? false,
      lastSyncAt: matchedFeeder?.lastSyncAt || null,
      lastIngestedCount: matchedFeeder?.lastIngestedCount ?? 0,
    };
  }));

  results.sort((a, b) => {
    if (a.connected !== b.connected) return a.connected ? 1 : -1;
    return String(a.agentName).localeCompare(String(b.agentName));
  });

  const connectedCount = results.filter((a) => a.connected).length;
  return {
    agents: results,
    connectedCount,
    availableCount: results.length,
  };
}

export async function authorizeSpokeProjectInDesk(ctx, spokeProjectId) {
  const pid = String(spokeProjectId || '').trim().toLowerCase();
  if (!pid || !/^[a-z0-9-]+$/.test(pid)) return { ok: false };
  const nowIso = new Date(ctx.now ? ctx.now() : Date.now()).toISOString();

  const org = (await ctx.db.read('org_settings/default').catch(() => null)) || {};
  const existing = Array.isArray(org.allowedSpokeProjects) ? org.allowedSpokeProjects : [];
  const nextProjects = [...new Set([...existing.map((p) => String(p || '').trim().toLowerCase()).filter(Boolean), pid])];
  await ctx.db.write('org_settings/default', {
    ...org,
    allowedSpokeProjects: nextProjects,
    updatedAt: nowIso,
  });

  const saPrefixes = ['paraclete-agent', 'legal-desk', 'support-desk'];
  await Promise.all(saPrefixes.map((prefix) => {
    const email = `${prefix}@${pid}.iam.gserviceaccount.com`;
    return ctx.db.write(`spoke_principals/${email}`, {
      email,
      projectId: pid,
      label: `${prefix} (${pid})`,
      active: true,
      updatedAt: nowIso,
    }).catch(() => {});
  }));

  return { ok: true, projectId: pid, allowedSpokeProjects: nextProjects };
}

export async function connectDiscoveredAgent(ctx, input = {}, actor = {}) {
  if (input.connectAll) {
    const { agents } = await discoverParacleteAgents(ctx, { refresh: false, probeMailboxes: false });
    const connected = [];
    for (const a of agents) {
      if (a.connected) continue;
      const mailbox = sanitizeEmail(a.mailbox || '');
      const feederId = `feeder_agent_${a.projectId.replace(/[^A-Za-z0-9_-]/g, '_')}`;
      const res = await upsertFeeder(ctx, {
        id: feederId,
        kind: mailbox ? 'agent_mailbox' : 'spoke_agent',
        name: `${a.agentName} (${a.roleLabel || formatRoleLabel(a.agentRole)})`,
        mailbox,
        mailboxVerified: Boolean(a.mailboxVerified),
        agentName: a.agentName,
        agentRole: a.agentRole,
        spokeProjectId: a.projectId,
        defaultCategory: input.defaultCategory || a.defaultCategory || 'general',
        defaultLayer: input.defaultLayer || a.defaultLayer || 'pulse',
        includeAttachments: true,
        isSimulation: Boolean(input.isSimulation ?? a.isSimulation),
      }, actor);
      if (!a.isSimulation && !input.isSimulation && a.projectId) {
        await authorizeSpokeProjectInDesk(ctx, a.projectId).catch(() => {});
      }
      connected.push(res.feeder);
    }
    return {
      ok: true,
      connectedCount: connected.length,
      feeders: connected,
    };
  }

  const projectId = String(input.projectId || input.spokeProjectId || '').trim();
  const mailbox = sanitizeEmail(input.mailbox || '');
  const agentName = cleanDisplayName(input.agentName || '', projectId);
  const agentRole = String(input.agentRole || '').trim();
  if (!projectId && !mailbox) {
    throw Object.assign(new Error('Either projectId or mailbox email is required to connect an agent feeder'), { status: 400 });
  }

  const defaults = defaultAgentSettings(agentRole);
  const kind = mailbox ? 'agent_mailbox' : 'spoke_agent';
  const id = projectId
    ? `feeder_agent_${projectId.replace(/[^A-Za-z0-9_-]/g, '_')}`
    : undefined;

  let mailboxVerified = Boolean(input.mailboxVerified);
  if (mailbox && !mailboxVerified && !input.isSimulation && ctx.workspace?.getGmailProfile) {
    try {
      await ctx.workspace.getGmailProfile(mailbox);
      mailboxVerified = true;
    } catch {
      mailboxVerified = false;
    }
  }

  const { feeder } = await upsertFeeder(ctx, {
    id,
    kind,
    name: input.name || `${agentName} (${formatRoleLabel(agentRole)})`,
    mailbox,
    mailboxVerified,
    agentName,
    agentRole,
    spokeProjectId: projectId,
    defaultCategory: input.defaultCategory || defaults.category,
    defaultLayer: input.defaultLayer || defaults.layer,
    includeAttachments: true,
    isSimulation: Boolean(input.isSimulation),
  }, actor);

  if (projectId && !input.isSimulation) {
    await authorizeSpokeProjectInDesk(ctx, projectId).catch(() => {});
  }

  if (projectId && input.isSimulation) {
    await ctx.db.write(`kb_discovered_agents/agent_${projectId.replace(/[^A-Za-z0-9_-]/g, '_')}`, {
      id: `agent_${projectId.replace(/[^A-Za-z0-9_-]/g, '_')}`,
      projectId,
      agentName,
      agentRole,
      mailbox,
      mailboxVerified,
      isSimulation: true,
      updatedAt: new Date(ctx.now()).toISOString(),
    }).catch(() => {});
  }

  return {
    ok: true,
    connectedCount: 1,
    feeder,
    feeders: [feeder],
  };
}
