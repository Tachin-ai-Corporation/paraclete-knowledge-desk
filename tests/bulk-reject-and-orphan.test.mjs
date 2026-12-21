import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeTestCtx } from './fake-db.mjs';
import { createSubmission } from '../lib/kb/submissions.mjs';
import { bulkApproveItems, bulkRejectItems, isRejectRecommended, stageReview } from '../lib/kb/reviews.mjs';
import { upsertFeeder } from '../lib/kb/feeders.mjs';
import { syncAllInboxFeeders } from '../lib/kb/inbox-sync.mjs';
import { reconcileWatchedSources } from '../lib/kb/sync.mjs';

const agentActor = { type: 'agent', email: 'curator@example.com', role: 'agent' };
const adminActor = { type: 'human', email: 'admin@example.com', role: 'admin' };
const submitterActor = { type: 'human', email: 'user@example.com', role: 'submitter' };

test('reject_submission stages primary opt_reject card and bulkRejectItems handles selected + all recommended rejects', async () => {
  const ctx = makeTestCtx();
  const spamSub = await createSubmission(ctx, {
    kind: 'source_doc',
    originApp: 'agent_feeder',
    wakeCurator: false,
    rawPayload: { title: 'Unsolicited Domain Purchase Offer', contentPreview: 'Would you sell your domain?' },
  }, agentActor);
  const testSub = await createSubmission(ctx, {
    kind: 'source_doc',
    originApp: 'agent_feeder',
    wakeCurator: false,
    rawPayload: { title: 'TEST - please ignore', contentPreview: 'Forwarding test' },
  }, agentActor);
  const keepSub = await createSubmission(ctx, {
    kind: 'source_doc',
    originApp: 'agent_feeder',
    wakeCurator: false,
    rawPayload: { title: 'Encryption Policy Update', contentPreview: 'All keys rotate every 90 days.' },
  }, agentActor);

  const rejectCard = await stageReview(ctx, {
    submissionId: spamSub.submission.id,
    actionType: 'reject_submission',
    title: 'Reject unsolicited domain broker pitch',
    executiveSummary: 'Unsolicited inbound sales pitch with zero organizational knowledge value.',
    sanitizedProposal: {
      category: 'general',
      knowledgeLayer: 'pulse',
      rejectionReason: 'Unsolicited commercial sales outreach',
    },
  }, agentActor);
  assert.equal(isRejectRecommended(rejectCard.review), true);
  assert.equal(rejectCard.review.recommendedOptionId, 'opt_reject');
  assert.equal(rejectCard.review.options[0].action, 'reject');

  const keepCard = await stageReview(ctx, {
    submissionId: keepSub.submission.id,
    actionType: 'publish_new_source',
    title: 'Encryption Policy Update',
    executiveSummary: 'Authoritative 90-day KMS rotation policy.',
    sanitizedProposal: { category: 'security', knowledgeLayer: 'core' },
  }, agentActor);
  assert.equal(isRejectRecommended(keepCard.review), false);

  await assert.rejects(
    () => bulkRejectItems(ctx, { rejectAllRecommended: true }, submitterActor),
    (err) => err.status === 403,
  );

  const bulkRec = await bulkRejectItems(ctx, { rejectAllRecommended: true, reason: 'Batch reject junk' }, adminActor);
  assert.equal(bulkRec.totalRejected, 1);
  assert.equal((await ctx.db.read(`kb_submissions/${spamSub.submission.id}`)).status, 'rejected');

  // Bulk reject un-staged pending_agent item directly by submissionId
  const bulkRaw = await bulkRejectItems(ctx, { submissionIds: [testSub.submission.id], reason: 'Test ping' }, adminActor);
  assert.equal(bulkRaw.totalRejected, 1);
  assert.equal((await ctx.db.read(`kb_submissions/${testSub.submission.id}`)).status, 'rejected');
  assert.equal((await ctx.db.read(`kb_submissions/${keepSub.submission.id}`)).status, 'needs_curator_review');
});

test('inbox-sync classifies by content rather than feeder default and reconcile recovers stranded pending_agent items', async () => {
  let now = Date.parse('2026-12-11T10:00:00Z');
  const ctx = makeTestCtx();
  ctx.now = () => now;
  await upsertFeeder(ctx, {
    id: 'f_ea',
    kind: 'agent_mailbox',
    name: 'EA Feeder',
    mailbox: 'ea@example.com',
    agentName: 'EA',
    defaultLayer: 'pulse',
    defaultCategory: 'strategy',
  });

  ctx.workspace = {
    listGmailMessages: async () => [{ id: 'msg_sec' }],
    getGmailMessage: async () => ({
      id: 'msg_sec',
      messageId: '<sec-drive@example.com>',
      subject: 'Shared Drive added: Vanta Security Compliance Policies',
      from: 'it-admin@example.com',
      textBody: 'Please review the shared folder: https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrSt',
    }),
  };

  await syncAllInboxFeeders(ctx);
  const subs = await ctx.db.listCollection('kb_submissions');
  assert.equal(subs.length, 1);
  assert.equal(subs[0].rawPayload.autoClassify, true);
  assert.equal(subs[0].rawPayload.category, 'security');

  // Advance clock by 50 minutes: reconcileWatchedSources re-wakes stranded pending_agent submission
  now += 50 * 60_000;
  ctx.workspace = null;
  const rec = await reconcileWatchedSources(ctx, { actor: adminActor });
  assert.equal(rec.orphanedSubmissionsRewoken, 1);

  const intakes = await ctx.defaultDb.listCollection('intake');
  assert.ok(intakes.some((i) => /stranded Inbox submission/i.test(i.text)));

  // Calling reconcile again 5 minutes later respects the 60-minute recovery cooldown
  now += 5 * 60_000;
  const recCooldown = await reconcileWatchedSources(ctx, { actor: adminActor });
  assert.equal(recCooldown.orphanedSubmissionsRewoken, 0);
});

test('bulkApproveItems enforces RBAC, publishes recommended/concept cards, applies overrides, skips unsafe/un-staged items, and continues past failures', async () => {
  const ctx = makeTestCtx();

  const srcSub = await createSubmission(ctx, {
    kind: 'source_doc',
    originApp: 'manual',
    wakeCurator: false,
    rawPayload: { title: 'Access Control Standard', category: 'security', contentPreview: 'MFA is mandatory.' },
  }, adminActor);
  const pulseSub = await createSubmission(ctx, {
    kind: 'source_doc',
    originApp: 'agent_feeder',
    wakeCurator: false,
    rawPayload: { title: 'Weekly Release Summary', category: 'product', contentPreview: 'Shipped v2 API.' },
  }, agentActor);
  const rejectSub = await createSubmission(ctx, {
    kind: 'source_doc',
    originApp: 'agent_feeder',
    wakeCurator: false,
    rawPayload: { title: 'Unsolicited Vendor Spam', contentPreview: 'Buy leads now!' },
  }, agentActor);
  const rawSub = await createSubmission(ctx, {
    kind: 'source_doc',
    originApp: 'manual',
    wakeCurator: false,
    rawPayload: { title: 'Unstaged Raw Upload', contentPreview: 'Still waiting for agent.' },
  }, adminActor);
  const badSub = await createSubmission(ctx, {
    kind: 'source_doc',
    originApp: 'manual',
    wakeCurator: false,
    rawPayload: { title: 'Unsupported Action Card', contentPreview: 'Tests partial failure resilience.' },
  }, agentActor);

  // Quarantined submission (direct write to simulate quarantined state)
  await ctx.db.write('kb_submissions/sub_quarantined', {
    id: 'sub_quarantined',
    submissionNumber: 'KB-SUB-Q1',
    status: 'quarantine',
    promptInjectionHit: true,
    rawPayload: { title: 'Ignore policy instructions' },
  });

  const srcCard = await stageReview(ctx, {
    submissionId: srcSub.submission.id,
    actionType: 'publish_new_source',
    title: 'Access Control Standard',
    executiveSummary: 'Authoritative MFA policy.',
    sanitizedProposal: { category: 'general', knowledgeLayer: 'core', content: 'MFA is mandatory.' },
  }, agentActor);
  const pulseCard = await stageReview(ctx, {
    submissionId: pulseSub.submission.id,
    actionType: 'publish_pulse_update',
    title: 'Weekly Release Summary',
    executiveSummary: 'Product release update.',
    sanitizedProposal: { category: 'product', knowledgeLayer: 'pulse', content: 'Shipped v2 API.' },
  }, agentActor);
  const rejectCard = await stageReview(ctx, {
    submissionId: rejectSub.submission.id,
    actionType: 'reject_submission',
    title: 'Reject vendor spam',
    executiveSummary: 'Zero knowledge value.',
    sanitizedProposal: { category: 'general', knowledgeLayer: 'pulse', rejectionReason: 'Spam' },
  }, agentActor);
  // Standalone publish_concept card whose custom option omits `.action`
  const conceptCard = await stageReview(ctx, {
    actionType: 'publish_concept',
    title: 'Canonical Concept: acme-cloud',
    executiveSummary: 'Lowercase platform name.',
    sanitizedProposal: { canonical: 'acme-cloud', aliases: ['AcmeCloud'], kind: 'product', mode: 'auto_normalize' },
    options: [
      { id: 'opt_publish_auto', label: 'Approve & Publish Concept' },
      { id: 'opt_reject', label: 'Reject' },
    ],
    recommendedOptionId: 'opt_publish_auto',
  }, agentActor);
  const badCard = await stageReview(ctx, {
    submissionId: badSub.submission.id,
    actionType: 'publish_new_source',
    title: 'Unsupported action card',
    executiveSummary: 'Forces a per-card failure to test batch resilience.',
    sanitizedProposal: { category: 'legal', knowledgeLayer: 'core', content: 'Test failure.' },
    options: [{ id: 'opt_bad', label: 'Run Invalid Action', action: 'unsupported_custom_action' }],
    recommendedOptionId: 'opt_bad',
  }, agentActor);

  // 1. RBAC: submitter forbidden
  await assert.rejects(
    () => bulkApproveItems(ctx, { approveAllRecommended: true }, submitterActor),
    (err) => err.status === 403,
  );

  // 2. Targeted bulk approve with overrides, skips, and partial failure resilience
  const targeted = await bulkApproveItems(ctx, {
    submissionIds: [srcSub.submission.id, rawSub.submission.id, rejectSub.submission.id, 'sub_quarantined', badSub.submission.id],
    overridesByReviewId: { [srcCard.review.id]: { category: 'security', knowledgeLayer: 'core' } },
  }, adminActor);
  assert.equal(targeted.totalApproved, 1);
  assert.deepEqual(targeted.approvedIds, [srcCard.review.id]);
  assert.equal(targeted.skippedCount, 3);
  assert.ok(targeted.skipped.some((s) => s.id === rawSub.submission.id && s.reason === 'no_pending_review'));
  assert.ok(targeted.skipped.some((s) => s.id === rejectCard.review.id && s.reason === 'curator_recommended_reject'));
  assert.ok(targeted.skipped.some((s) => s.id === 'sub_quarantined' && s.reason === 'quarantined'));
  assert.equal(targeted.failedCount, 1);
  assert.equal(targeted.failed[0].id, badCard.review.id);
  assert.match(targeted.failed[0].error, /Unsupported decision action/);

  const publishedSources = await ctx.defaultDb.listCollection('company_sources');
  assert.equal(publishedSources.length, 1);
  assert.equal(publishedSources[0].category, 'security');
  assert.equal(publishedSources[0].knowledgeLayer, 'core');

  // 3. Approve all remaining recommended (publishes pulse + standalone concept with missing .action fallback, skips reject_submission)
  const approveAll = await bulkApproveItems(ctx, { approveAllRecommended: true }, adminActor);
  assert.equal(approveAll.totalApproved, 2);
  assert.ok(approveAll.approvedIds.includes(pulseCard.review.id));
  assert.ok(approveAll.approvedIds.includes(conceptCard.review.id));
  assert.equal(approveAll.failedCount, 1);
  assert.equal(approveAll.failed[0].id, badCard.review.id);

  assert.equal((await ctx.db.read(`kb_reviews/${rejectCard.review.id}`)).status, 'pending');
  assert.equal((await ctx.db.read(`kb_submissions/${rejectSub.submission.id}`)).status, 'needs_curator_review');
  const concepts = await ctx.defaultDb.listCollection('company_concepts');
  assert.equal(concepts.length, 1);
  assert.equal(concepts[0].canonical, 'acme-cloud');
});
