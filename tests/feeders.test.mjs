import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeTestCtx } from './fake-db.mjs';
import { upsertFeeder } from '../lib/kb/feeders.mjs';
import { syncAllInboxFeeders } from '../lib/kb/inbox-sync.mjs';

test('agent mailbox feeder ingests email body + extracted CSV/TXT attachments into Pulse queue without duplicates', async () => {
  const ctx = makeTestCtx();
  const storedObjects = [];
  ctx.storage = {
    putObject: async (objectName, bytes) => {
      storedObjects.push({ objectName, size: bytes.length });
      return { ok: true, gcsUri: `gs://your-gcp-project-paraclete/${objectName}` };
    },
  };
  ctx.workspace = {
    listGmailMessages: async () => [{ id: 'msg_101' }],
    getGmailMessage: async () => ({
      id: 'msg_101',
      threadId: 'thr_101',
      subject: 'Weekly Customer Escalation & Onboarding Notes',
      from: 'Customer Lead <lead@example.com>',
      date: '2026-12-10T18:00:00Z',
      textBody: 'Here is this week summary: onboarding time improved to 2 business days.',
      attachments: [
        {
          attachmentId: 'att_1',
          filename: 'onboarding-metrics.txt',
          mimeType: 'text/plain',
          size: 64,
        },
      ],
    }),
    getGmailAttachment: async () => Buffer.from('Key Metric: Median onboarding duration is 2 days across Q4.', 'utf8'),
  };

  const admin = { type: 'human', email: 'admin@example.com', role: 'admin' };
  const { feeder } = await upsertFeeder(ctx, {
    kind: 'agent_mailbox',
    name: 'Support Agent Mailbox',
    mailbox: 'support-agent@example.com',
    agentName: 'Millie',
    defaultCategory: 'customer',
    defaultLayer: 'pulse',
    isSimulation: true,
  }, admin);

  const firstRun = await syncAllInboxFeeders(ctx, { feederId: feeder.id, actor: admin });
  assert.equal(firstRun.checkedFeeders, 1);
  assert.equal(firstRun.ingestedCount, 1);
  assert.equal(firstRun.attachmentsExtracted, 1);
  assert.equal(storedObjects.length, 1);

  const sub = await ctx.db.read(`kb_submissions/${firstRun.submissions[0]}`);
  assert.equal(sub.knowledgeLayer, 'pulse');
  assert.equal(sub.originApp, 'agent_feeder');
  assert.match(sub.rawPayload.contentPreview, /Median onboarding duration is 2 days/);
  assert.equal(sub.rawPayload.attachments[0].filename, 'onboarding-metrics.txt');

  // Second sync deduplicates the same message id
  const secondRun = await syncAllInboxFeeders(ctx, { feederId: feeder.id, actor: admin });
  assert.equal(secondRun.ingestedCount, 0);
});
