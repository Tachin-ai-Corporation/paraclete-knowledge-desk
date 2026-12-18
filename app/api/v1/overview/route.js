import { apiHandler } from '@/lib/kb/route.mjs';
import { computeKnowledgeFacets, listCompanyConcepts, listCompanyPrecedents, listCompanySources } from '@/lib/desk-core/company-knowledge.mjs';
import { listSubmissions } from '@/lib/kb/submissions.mjs';
import { listReviews } from '@/lib/kb/reviews.mjs';
import { listContradictions } from '@/lib/kb/contradictions.mjs';
import { listChases } from '@/lib/kb/chases.mjs';
import { listFeeders } from '@/lib/kb/feeders.mjs';
import { listEngagements } from '@/lib/kb/engagements.mjs';

export const dynamic = 'force-dynamic';

export const GET = apiHandler(async ({ ctx, actor }) => {
  const [inst, org, submissions, reviews, conflicts, chases, sources, precedents, concepts, feeders, engagements] = await Promise.all([
    ctx.defaultDb.read('agent/instance').catch(() => null),
    ctx.db.read('org_settings/default').catch(() => null),
    listSubmissions(ctx, { status: 'pending_agent,needs_curator_review,quarantine', limit: 200 }),
    listReviews(ctx, { status: 'pending,revision_requested', limit: 200 }),
    listContradictions(ctx, { limit: 100 }),
    listChases(ctx, { limit: 100 }),
    listCompanySources(ctx),
    listCompanyPrecedents(ctx),
    listCompanyConcepts(ctx).catch(() => []),
    listFeeders(ctx),
    listEngagements(ctx, { status: 'open', limit: 100 }),
  ]);

  const pendingReviews = reviews.reviews.filter((r) => r.status === 'pending' || r.status === 'revision_requested');
  const pendingSubmissions = submissions.submissions.filter((s) => s.status === 'pending_agent' || s.status === 'needs_curator_review');
  const openConflicts = conflicts.conflicts.filter((c) => c.status === 'open');
  const staleSources = sources.filter((s) => s.isStale);
  const pendingChases = chases.chases.filter((c) => c.status === 'pending_reply');
  const pulseItems = sources.filter((s) => s.knowledgeLayer === 'pulse' && s.kind !== 'drive_folder');
  const coreSources = sources.filter((s) => s.knowledgeLayer !== 'pulse' && s.kind !== 'drive_folder');
  const facets = computeKnowledgeFacets(sources, precedents);
  const sevenDaysAgo = ctx.now() - 7 * 86_400_000;
  const recentPulseCount = pulseItems.filter((p) => (Date.parse(p.updatedAt || p.createdAt || '') || 0) >= sevenDaysAgo).length;

  const configuredName = String(org?.agentName || '').trim();
  const resolvedAgentName = (configuredName && configuredName !== 'Knowledge Curator' ? configuredName : '')
    || inst?.agent_name
    || configuredName
    || ctx.config.agentName
    || 'Knowledge Curator';

  return {
    actor,
    org: {
      agentName: resolvedAgentName,
      agentDashboardUrl: org?.agentDashboardUrl || ctx.config.agentDashboardUrl || null,
      inboxAddress: org?.inboxAddress || 'kb@example.com',
      allowedSpokeProjects: org?.allowedSpokeProjects || [],
      defaultFreshnessDays: org?.defaultFreshnessDays || 90,
      projectId: ctx.config.projectId,
    },
    curator: {
      status: inst?.status || 'unknown',
      role: inst?.role || 'knowledge-curator',
      name: inst?.agent_name || org?.agentName || 'Knowledge Curator',
      commit: inst?.commit || null,
      readyAt: inst?.ready_at || null,
    },
    counts: {
      pendingReviews: reviews.total ?? pendingReviews.length,
      pendingSubmissions: pendingSubmissions.length,
      quarantinedSubmissions: submissions.submissions.filter((s) => s.status === 'quarantine').length,
      openConflicts: openConflicts.length,
      staleSources: staleSources.length,
      pendingChases: pendingChases.length,
      activeSources: sources.filter((s) => s.kind !== 'drive_folder').length,
      coreSources: coreSources.length,
      pulseUpdates: pulseItems.length,
      recentPulseUpdates: recentPulseCount,
      activePrecedents: precedents.length,
      activeConcepts: concepts.length,
      activeFeeders: feeders.filter((f) => f.enabled !== false).length,
      totalFeeders: feeders.length,
      openEngagements: engagements.total || 0,
      ingestionAnomalies: (submissions.ingestionAnomalies || []).length,
    },
    facets,
    pendingReviews: pendingReviews.slice(0, 8),
    openConflicts: openConflicts.slice(0, 8),
    staleSources: staleSources.slice(0, 8),
    ingestionAnomalies: (submissions.ingestionAnomalies || []).slice(0, 8),
    recentPulse: pulseItems.slice(0, 6).map(({ chunks: _c, ...meta }) => meta),
    feeders: feeders.slice(0, 8),
  };
}, { roles: ['admin', 'curator', 'agent', 'submitter'] });
