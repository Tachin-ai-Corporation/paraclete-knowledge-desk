import { apiHandler } from '@/lib/kb/route.mjs';
import { inferKnowledgeLayer, normalizeCategory, normalizeLayer } from '@/lib/desk-core/company-knowledge.mjs';
import { createSubmission } from '@/lib/kb/submissions.mjs';

export const dynamic = 'force-dynamic';

/**
 * OIDC-authenticated intake endpoint called by ANY Paraclete agent (`kb-submit` / `kb-feed-inbox`)
 * to push inbox summaries, email attachments, operational updates (`pulse`), or candidate core
 * references into the central Knowledge Base.
 */
export const POST = apiHandler(async ({ req, ctx, actor }) => {
  const body = await req.json();
  const title = String(body.title || body.subject || body.question || '').trim();
  const content = String(body.content || body.contentPreview || body.approvedAnswer || '').trim();
  if (!title && !content) {
    throw Object.assign(new Error('title or content is required'), { status: 400 });
  }

  const originAgent = String(body.originAgent || body.agentName || actor.email || '').trim();
  const category = normalizeCategory(body.category || title, 'general');
  const knowledgeLayer = normalizeLayer(
    body.knowledgeLayer || body.layer || inferKnowledgeLayer({ originApp: 'agent_feeder', title, summary: content }),
    'pulse',
  );
  const kind = body.question && body.approvedAnswer ? 'precedent_candidate' : (body.kind || 'source_doc');

  return createSubmission(ctx, {
    kind,
    originApp: body.originApp || 'agent_feeder',
    sourceMatterRef: body.sourceRef || body.sourceMatterRef || (originAgent ? `agent:${originAgent}` : ''),
    submittedBy: body.submittedBy || originAgent || actor.email,
    isSimulation: Boolean(body.isSimulation),
    wakeCurator: body.wakeCurator,
    rawPayload: {
      title: title || 'Agent Knowledge Signal',
      category,
      subcategory: String(body.subcategory || ''),
      knowledgeLayer,
      originAgent,
      feederId: String(body.feederId || ''),
      ownerEmail: String(body.ownerEmail || actor.email || ''),
      driveId: String(body.driveId || ''),
      webViewLink: String(body.webViewLink || ''),
      attachments: Array.isArray(body.attachments) ? body.attachments : [],
      question: String(body.question || ''),
      approvedAnswer: String(body.approvedAnswer || ''),
      fallbackPosition: String(body.fallbackPosition || ''),
      contentPreview: content,
    },
  }, actor);
}, { roles: ['admin', 'curator', 'agent', 'submitter'] });
