import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeTestCtx } from './fake-db.mjs';
import { createSubmission } from '../lib/kb/submissions.mjs';
import { bulkRejectItems, isRejectRecommended, stageReview } from '../lib/kb/reviews.mjs';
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
