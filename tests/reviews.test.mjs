import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeTestCtx } from './fake-db.mjs';
import { createSubmission } from '../lib/kb/submissions.mjs';
import { decideReview, stageReview } from '../lib/kb/reviews.mjs';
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

  const cleanup = await cleanupSimulationAll(ctx, admin);
  assert.equal(cleanup.ok, true);
  assert.equal((await ctx.defaultDb.listCollection('company_precedents')).length, 0);
  assert.equal((await ctx.db.listCollection('kb_reviews')).length, 0);

  const audit = await verifyAuditChain(ctx);
  assert.equal(audit.verified, true);
});
