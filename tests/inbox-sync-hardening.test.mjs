import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeTestCtx } from './fake-db.mjs';
import {
  classifyAutomatedEmail,
  extractDriveLinks,
  syncAllInboxFeeders,
} from '../lib/kb/inbox-sync.mjs';
import { upsertFeeder } from '../lib/kb/feeders.mjs';
import { createSubmission } from '../lib/kb/submissions.mjs';

test('inbox-sync filters Reply-To masked noreply & calendar invites while preserving Drive shares and deduplicating cross-mailbox broadcasts', async () => {
  const driveText = 'You have been added to Vanta policies: https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrSt';
  const links = extractDriveLinks(driveText);
  assert.equal(links.length, 1);
  assert.equal(links[0].driveId, '1AbCdEfGhIjKlMnOpQrSt');

  // Automated Reply-To masking bug regression check
  const maskedAutomated = classifyAutomatedEmail({
    from: 'drive-other-noreply@example.com',
    replyTo: 'human-sharer@example.com',
    subject: 'Random non-Drive automated notice',
  }, 'agent@example.com', []);
  assert.equal(maskedAutomated.skip, true);

  // Drive share notification with extractable Drive link should be preserved for Curator inspection
  const validDriveShare = classifyAutomatedEmail({
    from: 'drive-shares-dm-noreply@example.com',
    replyTo: 'human-sharer@example.com',
    subject: 'Folder shared with you: "Vanta policies"',
  }, 'agent@example.com', links);
  assert.equal(validDriveShare.skip, false);
  assert.equal(validDriveShare.isDriveShare, true);

  // Calendar invite + .ics skipped
  const calInvite = classifyAutomatedEmail({
    from: 'organizer@example.com',
    subject: 'Updated invitation: Platform Weekly @ Wed',
    attachments: [{ filename: 'invite.ics', mimeType: 'text/calendar' }],
  }, 'agent@example.com', []);
  assert.equal(calInvite.skip, true);
  assert.equal(calInvite.reason, 'calendar_invite');

  const ctx = makeTestCtx();
  await upsertFeeder(ctx, { id: 'f_millie', kind: 'agent_mailbox', name: 'Agent A', mailbox: 'a@example.com', agentName: 'A', defaultLayer: 'pulse', defaultCategory: 'operations' });
  await upsertFeeder(ctx, { id: 'f_ava', kind: 'agent_mailbox', name: 'Agent B', mailbox: 'b@example.com', agentName: 'B', defaultLayer: 'pulse', defaultCategory: 'customer' });

  const broadcastMsg = {
    id: 'msg_broadcast',
    messageId: '<broadcast-1@example.com>',
    subject: 'IMPORTANT - Corporate Device Security Policy',
    from: 'security@example.com',
    replyTo: 'security@example.com',
    textBody: 'Effective Monday all laptops must enable disk encryption and MDM enrollment.',
    htmlBody: '',
    attachments: [],
  };
  const policyTwo = {
    id: 'msg_second',
    messageId: '<second-2@example.com>',
    subject: 'Spreadsheet shared with you: "Laptop Inventory"',
    from: 'drive-shares-noreply@example.com',
    replyTo: 'it@example.com',
    textBody: 'Open sheet: https://docs.google.com/spreadsheets/d/1ZxYwVuTsRqPoNmLkJiHg/edit',
    htmlBody: '',
    attachments: [],
  };

  ctx.workspace = {
    listGmailMessages: async (mailbox) => (mailbox === 'a@example.com'
      ? [{ id: 'msg_broadcast' }, { id: 'msg_cal' }, { id: 'msg_second' }]
      : [{ id: 'msg_broadcast_copy' }]),
    getGmailMessage: async (_mailbox, id) => {
      if (id === 'msg_cal') {
        return {
          id: 'msg_cal',
          subject: 'Invitation: Weekly Sync',
          from: 'lead@example.com',
          attachments: [{ filename: 'invite.ics', mimeType: 'text/calendar' }],
          textBody: 'Join calendar meeting',
        };
      }
      if (id === 'msg_second') return policyTwo;
      return { ...broadcastMsg, id };
    },
  };

  const syncRes = await syncAllInboxFeeders(ctx);
  // 2 ingested (broadcast once + drive share once), 1 calendar skipped, 1 cross-mailbox duplicate prevented
  assert.equal(syncRes.ingestedCount, 2);
  assert.equal(syncRes.skippedCount, 1);
  assert.equal(syncRes.deduplicatedCount, 1);

  // Batch wakeup sends exactly ONE consolidated intake wakeup across the 2 synced submissions
  const intakeDocs = await ctx.defaultDb.listCollection('intake');
  assert.equal(intakeDocs.length, 1);
  assert.match(intakeDocs[0].text, /2 feeder submissions queued/i);

  // Drive-share submission has driveId attached directly
  const subs = await ctx.db.listCollection('kb_submissions');
  const driveSub = subs.find((s) => s.rawPayload?.driveId === '1ZxYwVuTsRqPoNmLkJiHg');
  assert.ok(driveSub);
});

test('createSubmission preserves autoClassify flag for uncategorized inbox drops', async () => {
  const ctx = makeTestCtx();
  const res = await createSubmission(ctx, {
    kind: 'source_doc',
    originApp: 'upload_drop',
    wakeCurator: false,
    rawPayload: {
      title: 'Mystery Policy',
      autoClassify: true,
      contentPreview: 'All employees must complete SOC 2 training within 14 days.',
    },
  }, { type: 'human', email: 'user@example.com', role: 'admin' });
  assert.equal(res.submission.rawPayload.autoClassify, true);
});
