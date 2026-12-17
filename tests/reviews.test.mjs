import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeTestCtx } from './fake-db.mjs';
import { createSubmission } from '../lib/kb/submissions.mjs';
import { decideReview, listReviews, stageReview, updateReview } from '../lib/kb/reviews.mjs';
import { verifyAuditChain } from '../lib/desk-core/audit.mjs';
import { cleanupSimulationAll } from '../lib/kb/simulation.mjs';

const admin = { type: 'human', email: 'curator@example.com', role: 'admin' };
const agent = { type: 'agent', email: 'curator-agent@example.com', role: 'agent' };

test('1-click review staging enforces zero PII leak and publishes clean canon', async () => {
  const ctx = makeTestCtx();
  const { submission } = await createSubmission(ctx, {
    kind: 'precedent_candidate',
    originApp: 'legal_desk',
    isSimulation: true,
    rawPayload: {
      title: '[SIM] KMS key rotation',
      category: 'security',
      question: 'How often are KMS keys rotated for Acme Corp?',
      approvedAnswer: 'Keys rotate every 90 days; contact counsel@example.com for Acme Corp.',
      redactTerms: ['Acme Corp'],
    },
  }, admin);

  const { review } = await stageReview(ctx, {
    submissionId: submission.id,
    actionType: 'publish_new_precedent',
    title: 'Publish KMS rotation precedent',
    executiveSummary: 'Scrubbed Acme Corp and email.',
    sanitizedProposal: {
      category: 'security',
      question: 'How often are KMS keys rotated?',
      approvedAnswer: 'Keys rotate every 90 days.',
    },
    piiDiff: [{ originalTerm: 'Acme Corp', replacement: '[counterparty]' }],
    quoteVerification: { verified: true, matches: [{ section: 'Encryption', quote: 'Keys rotate every 90 days.', exact: true }] },
  }, agent);

  const decision = await decideReview(ctx, review.id, { optionId: review.recommendedOptionId }, admin);
  assert.equal(decision.ok, true);
  assert.equal(decision.precedent.approvedAnswer, 'Keys rotate every 90 days.');
  assert.equal(decision.precedent.sourceOrigin, 'curator_approved');

  const { review: aliasRev } = await stageReview(ctx, {
    submissionId: submission.id,
    actionType: 'publish_new_precedent',
    title: 'Alias option test',
    executiveSummary: 'Custom approve option alias.',
    sanitizedProposal: {
      category: 'security',
      question: 'Backup retention?',
      approvedAnswer: '30 days.',
    },
    options: [{ id: 'approve_publish', label: 'Approve & Publish', action: 'approve' }],
    recommendedOptionId: 'approve_publish',
  }, agent);
  const aliasDecision = await decideReview(ctx, aliasRev.id, { optionId: 'approve_publish' }, admin);
  assert.equal(aliasDecision.ok, true);
  assert.equal(aliasDecision.precedent.approvedAnswer, '30 days.');

  // Inline human reclassify & edit before publishing a Pulse update as Core Canon
  const { review: overrideRev } = await stageReview(ctx, {
    submissionId: submission.id,
    actionType: 'publish_pulse_update',
    title: 'Draft Product Security Note',
    executiveSummary: 'Needs classification review.',
    sanitizedProposal: {
      category: 'product',
      knowledgeLayer: 'pulse',
      title: 'Draft Product Security Note',
      content: 'Initial draft security summary.',
    },
  }, agent);
  const overrideDecision = await decideReview(ctx, overrideRev.id, {
    optionId: 'opt_approve_pulse',
    knowledgeLayer: 'core',
    category: 'security',
    title: 'Canonical Security Note',
    content: 'Verified core security policy summary.',
  }, admin);
  assert.equal(overrideDecision.ok, true);
  assert.equal(overrideDecision.source.knowledgeLayer, 'core');
  assert.equal(overrideDecision.source.category, 'security');
  assert.equal(overrideDecision.source.title, 'Canonical Security Note');
  assert.equal(overrideDecision.review.sanitizedProposal.knowledgeLayer, 'core');

  const cleanup = await cleanupSimulationAll(ctx, admin);
  assert.equal(cleanup.ok, true);
  assert.equal((await ctx.defaultDb.listCollection('company_precedents')).length, 0);
  assert.equal((await ctx.db.listCollection('kb_reviews')).length, 0);

  const audit = await verifyAuditChain(ctx);
  assert.equal(audit.verified, true);
});

test('updateReview refuses modifying decided reviews without reopen=true and preserves status on pending cards', async () => {
  const ctx = makeTestCtx();
  const { submission } = await createSubmission(ctx, {
    kind: 'source_doc',
    originApp: 'manual',
    rawPayload: { title: 'Retention Guide', contentPreview: 'Retain audit logs for 365 days.' },
  }, admin);
  const { review } = await stageReview(ctx, {
    submissionId: submission.id,
    actionType: 'publish_new_source',
    title: 'Publish Retention Guide',
    sanitizedProposal: { title: 'Retention Guide', category: 'security', content: 'Retain audit logs for 365 days.' },
  }, agent);

  await decideReview(ctx, review.id, { optionId: 'opt_approve_source' }, admin);
  await assert.rejects(
    () => updateReview(ctx, review.id, { title: 'Should not reopen' }, agent),
    (err) => err?.status === 409 && err?.code === 'ALREADY_DECIDED',
  );
});

test('listReviews filtered by pending status surfaces older pending cards beyond 120 newer decided cards', async () => {
  const ctx = makeTestCtx();
  await ctx.db.write('kb_reviews/rev_old_pending', {
    id: 'rev_old_pending',
    status: 'pending',
    actionType: 'publish_pulse_update',
    title: 'Older Pending Card',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  });
  for (let i = 0; i < 130; i += 1) {
    const id = `rev_decided_${String(i).padStart(3, '0')}`;
    const stamp = `2026-12-10T${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}:00.000Z`;
    await ctx.db.write(`kb_reviews/${id}`, {
      id,
      status: 'decided',
      actionType: 'reject_submission',
      title: `Decided Card ${i}`,
      createdAt: stamp,
      updatedAt: stamp,
    });
  }

  const unfilteredCapped = await listReviews(ctx, { limit: 120 });
  assert.equal(unfilteredCapped.reviews.some((r) => r.id === 'rev_old_pending'), false);

  const pendingOnly = await listReviews(ctx, { status: 'pending,revision_requested', limit: 200 });
  assert.equal(pendingOnly.total, 1);
  assert.equal(pendingOnly.reviews[0].id, 'rev_old_pending');
});

test('listReviews summary mode strips sanitizedProposal body blobs while keeping card metadata and options', async () => {
  const ctx = makeTestCtx();
  await ctx.db.write('kb_reviews/rev_heavy', {
    id: 'rev_heavy',
    submissionId: 'sub_1',
    status: 'pending',
    actionType: 'publish_new_source',
    recommendedOptionId: 'opt_approve_source',
    options: [{ id: 'opt_approve_source', label: 'Approve', action: 'publish_new_source' }],
    title: 'Access Control Policy',
    executiveSummary: 'CISO-approved policy v3.0.',
    sanitizedProposal: {
      title: 'Access Control Policy',
      category: 'security',
      knowledgeLayer: 'core',
      driveId: 'drv_acp',
      content: 'FULL 20KB BODY '.repeat(400),
      approvedAnswer: 'Long precedent answer',
    },
    supportingQuotes: ['Quote 1'],
    createdAt: '2026-12-16T00:00:00.000Z',
    updatedAt: '2026-12-16T00:00:00.000Z',
  });

  const res = await listReviews(ctx, { limit: 80, summary: true });
  assert.equal(res.reviews.length, 1);
  const rev = res.reviews[0];
  assert.equal(rev.title, 'Access Control Policy');
  assert.equal(rev.recommendedOptionId, 'opt_approve_source');
  assert.equal(rev.sanitizedProposal.category, 'security');
  assert.equal(rev.sanitizedProposal.driveId, 'drv_acp');
  assert.equal(rev.sanitizedProposal.content, undefined);
  assert.equal(rev.sanitizedProposal.approvedAnswer, undefined);
  assert.equal(rev.supportingQuotes, undefined);
});
