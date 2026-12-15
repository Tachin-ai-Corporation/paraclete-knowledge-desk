import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeTestCtx } from './fake-db.mjs';
import { upsertFeeder } from '../lib/kb/feeders.mjs';
import {
  collectSpokeEngagementReplies,
  createEngagement,
  listDueEngagementFeeders,
  listEngagements,
  reconcileAutoEngagements,
  respondToEngagement,
} from '../lib/kb/engagements.mjs';
import { cleanupSimulationAll } from '../lib/kb/simulation.mjs';

test('engagement lifecycle: due detection, spoke wakeup fallback, serving pulse/core items + rationale, thread collect, and sim cleanup', async () => {
  const ctx = makeTestCtx();
  ctx.config.workerAudience = 'https://kb-worker.example.com';
  ctx.getGcpToken = async () => 'fake-gcp-token';

  const storedObjects = [];
  ctx.storage = {
    putObject: async (objectName, bytes) => {
      storedObjects.push({ objectName, size: bytes.length });
      return { ok: true, gcsUri: `gs://your-gcp-project-paraclete/${objectName}` };
    },
  };

  await ctx.defaultDb.write('config/workspace_account', { account: 'curator@example.com' });
  await ctx.db.write('org_settings/default', {
    agentName: 'Curator',
    inboxAddress: 'curator@example.com',
    wakeCuratorOnIntake: true,
  });

  const admin = { type: 'human', email: 'admin@example.com', role: 'admin' };
  const { feeder } = await upsertFeeder(ctx, {
    id: 'feeder_agent_spoke-support-01',
    kind: 'agent_mailbox',
    name: 'Support Agent',
    mailbox: 'support@example.com',
    agentName: 'Ava',
    agentRole: 'support-specialist',
    spokeProjectId: 'spoke-support-01',
    defaultCategory: 'customer',
    defaultLayer: 'pulse',
    engageIntervalHours: 12,
    isSimulation: true,
  }, admin);
  assert.equal(feeder.autoEngage, true);
  assert.equal(feeder.engageIntervalHours, 12);

  // 1. Feeder is immediately due (lastEngagedAt is null)
  const dueBefore = await listDueEngagementFeeders(ctx);
  assert.equal(dueBefore.dueCount, 1);

  // 2. Create engagement (sim mode uses hub_queue without hitting external GCP)
  const created = await createEngagement(ctx, { feederId: feeder.id, topic: 'Q4 Support Signals', isSimulation: true }, admin);
  assert.equal(created.count, 1);
  const eng = created.engagement;
  assert.equal(eng.status, 'open');
  assert.equal(eng.deliveryChannel, 'hub_queue');
  assert.match(eng.prompt, /kb-requests respond/);

  // Open engagement prevents duplicate due check-in
  const dueDuring = await listDueEngagementFeeders(ctx);
  assert.equal(dueDuring.dueCount, 0);

  // 3. Peer agent responds serving both a Pulse update with rationale and a base64 attachment file for Core Canon
  const sampleDoc = Buffer.from('# Escalation Playbook\n\nRoute Sev-1 issues within 15 minutes.', 'utf8').toString('base64');
  const res = await respondToEngagement(ctx, eng.id, {
    originAgent: 'Ava',
    summary: 'Shared Q4 escalation trends and updated Sev-1 routing doc.',
    isSimulation: true,
    items: [
      {
        title: 'Q4 Onboarding SLA Improvement',
        content: 'Median enterprise onboarding time dropped from 5 days to 2 business days.',
        category: 'customer',
        knowledgeLayer: 'pulse',
        rationale: 'Customers repeatedly ask during renewal reviews.',
      },
      {
        filename: 'escalation-playbook.md',
        contentBase64: sampleDoc,
        category: 'customer',
        knowledgeLayer: 'core',
        rationale: 'New mandatory Sev-1 escalation path.',
      },
    ],
  }, { type: 'agent', email: 'paraclete-agent@your-gcp-project.iam.gserviceaccount.com', role: 'agent' });

  assert.equal(res.ok, true);
  assert.equal(res.servedCount, 2);
  assert.equal(res.engagement.status, 'responded');
  assert.equal(res.engagement.servedSubmissions.length, 2);
  assert.equal(storedObjects.length, 1);

  const pulseSub = await ctx.db.read(`kb_submissions/${res.submissions[0].id}`);
  assert.equal(pulseSub.originApp, 'agent_engagement');
  assert.equal(pulseSub.rawPayload.engagementId, eng.id);
  assert.equal(pulseSub.rawPayload.agentRationale, 'Customers repeatedly ask during renewal reviews.');

  // 4. Test thread collection from a live non-simulation spoke wakeup
  await upsertFeeder(ctx, {
    id: 'feeder_agent_spoke-legal-02',
    kind: 'spoke_agent',
    name: 'Legal Agent',
    agentName: 'Lex',
    agentRole: 'legal-advisor',
    spokeProjectId: 'spoke-legal-02',
    defaultCategory: 'legal',
    defaultLayer: 'pulse',
    isSimulation: false,
  }, admin);

  const writtenMessages = [];
  ctx.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.includes('/projects/spoke-legal-02/databases/(default)/documents/threads/')) {
      if ((init.method || 'GET') === 'GET') return new Response('{}', { status: 404 });
      return new Response(JSON.stringify({ name: 'projects/spoke-legal-02/databases/(default)/documents/threads/t' }), { status: 200 });
    }
    if (u.includes('/projects/spoke-legal-02/databases/(default)/documents/messages') && (init.method || 'GET') === 'PATCH') {
      writtenMessages.push(JSON.parse(init.body || '{}'));
      return new Response(JSON.stringify({ name: 'projects/spoke-legal-02/databases/(default)/documents/messages/m1' }), { status: 200 });
    }
    if (u.includes('/projects/spoke-legal-02/databases/(default)/documents:runQuery')) {
      return new Response(JSON.stringify([
        {
          document: {
            name: 'projects/spoke-legal-02/databases/(default)/documents/messages/m_reply',
            fields: {
              thread_id: { stringValue: 't-kb-engage-feeder_agent_spoke-legal-02' },
              sender: { stringValue: 'agent' },
              timestamp: { timestampValue: '2099-01-01T00:00:00.000Z' },
              text: { stringValue: 'Updated subprocessor addendum finalized; see summary of DPA clause v3.' },
            },
          },
        },
      ]), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  };

  const spokeCreated = await createEngagement(ctx, { projectId: 'spoke-legal-02' }, admin);
  assert.equal(spokeCreated.engagement.deliveryChannel, 'spoke_wakeup');
  assert.equal(writtenMessages.length, 1);

  const collected = await collectSpokeEngagementReplies(ctx, admin);
  assert.equal(collected.collected, 1);
  const { engagements: legalEngs } = await listEngagements(ctx, { projectId: 'spoke-legal-02' });
  assert.equal(legalEngs[0].status, 'responded');
  assert.equal(legalEngs[0].servedSubmissions.length, 1);

  // 5. Simulation cleanup removes simulation engagements + feeders + submissions
  const cleaned = await cleanupSimulationAll(ctx);
  assert.equal(cleaned.deleted.kb_engagements, 1);
  assert.equal(cleaned.deleted.kb_feeders, 1);
  assert.equal(cleaned.deleted.kb_submissions, 2);
});

test('reconcileAutoEngagements retries queued_for_pull engagements and upgrades them to delivered once spoke push succeeds', async () => {
  const ctx = makeTestCtx();
  ctx.getGcpToken = async () => 'fake-gcp-token';
  await ctx.defaultDb.write('config/workspace_account', { account: 'curator@example.com' });
  await ctx.db.write('org_settings/default', { agentName: 'Bob', inboxAddress: 'curator@example.com' });

  const admin = { type: 'human', email: 'admin@example.com', role: 'admin' };
  await upsertFeeder(ctx, {
    id: 'feeder_agent_spoke-retry-01',
    kind: 'agent_mailbox',
    name: 'Darcy',
    agentName: 'Darcy',
    agentRole: 'legal-advisor',
    spokeProjectId: 'spoke-retry-01',
    mailbox: 'darcy@example.com',
    defaultCategory: 'legal',
    autoEngage: true,
    engageIntervalHours: 24,
    lastEngagedAt: new Date(ctx.now()).toISOString(),
  }, admin);

  await ctx.db.write('kb_engagements/eng_retry_01', {
    id: 'eng_retry_01',
    feederId: 'feeder_agent_spoke-retry-01',
    targetProjectId: 'spoke-retry-01',
    targetAgentName: 'Darcy',
    targetAgentRole: 'legal-advisor',
    targetMailbox: 'darcy@example.com',
    status: 'open',
    deliveryChannel: 'hub_queue',
    deliveryStatus: 'queued_for_pull',
    spokeThreadId: '',
    prompt: 'Hi Darcy — share legal updates.',
    createdAt: '2026-12-12T01:34:10.863Z',
    updatedAt: '2026-12-12T01:34:10.863Z',
  });

  const writtenMessages = [];
  ctx.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.includes('/documents/threads/') && init.method === 'PATCH') {
      return new Response(JSON.stringify({ name: 'threads/t', fields: {} }), { status: 200 });
    }
    if (u.includes('/documents/messages/') && init.method === 'PATCH') {
      writtenMessages.push(u);
      return new Response(JSON.stringify({ name: 'messages/m', fields: {} }), { status: 200 });
    }
    if (u.includes(':runQuery')) {
      return new Response(JSON.stringify([]), { status: 200 });
    }
    return new Response('{}', { status: 404 });
  };

  const res = await reconcileAutoEngagements(ctx, admin);
  assert.equal(res.retriedDelivered, 1);
  assert.equal(writtenMessages.length, 1);

  const updated = await ctx.db.read('kb_engagements/eng_retry_01');
  assert.equal(updated.deliveryChannel, 'spoke_wakeup');
  assert.equal(updated.deliveryStatus, 'delivered');
  assert.equal(updated.spokeThreadId, 't-kb-engage-feeder_agent_spoke-retry-01');
});
