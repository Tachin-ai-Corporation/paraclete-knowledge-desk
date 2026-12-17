import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeTestCtx } from './fake-db.mjs';
import { discoverParacleteAgents, connectDiscoveredAgent } from '../lib/kb/agent-discovery.mjs';
import { cleanupSimulationAll } from '../lib/kb/simulation.mjs';

test('discoverParacleteAgents discovers sibling agents, excludes host project, verifies mailboxes, and connects in 1 click', async () => {
  const ctx = makeTestCtx();
  ctx.config.projectId = 'curator-host-001';
  ctx.getGcpToken = async () => 'fake-gcp-token';

  await ctx.db.write('org_settings/default', {
    inboxAddress: 'curator@example.net',
    agentName: 'Curator',
    allowedSpokeProjects: ['spoke-exec-003'],
  });
  await ctx.defaultDb.write('config/workspace_account', {
    account: 'curator@example.net',
  });

  ctx.fetch = async (url) => {
    const u = String(url);
    if (u.includes('cloudresourcemanager.googleapis.com/v3/projects:search')) {
      return new Response(JSON.stringify({
        projects: [
          {
            projectId: 'curator-host-001',
            displayName: 'Paraclete Host',
            lifecycleState: 'ACTIVE',
            labels: { paraclete: 'knowledge-curator' },
          },
          {
            projectId: 'spoke-support-002',
            displayName: 'Paraclete Support',
            lifecycleState: 'ACTIVE',
            labels: { paraclete: 'support-specialist' },
          },
          {
            projectId: 'spoke-exec-003',
            displayName: 'Paraclete Exec',
            lifecycleState: 'ACTIVE',
            labels: { paraclete: 'executive-assistant' },
          },
        ],
      }), { status: 200 });
    }
    if (u.includes('/projects/spoke-support-002/databases/(default)/documents/agent/instance')) {
      return new Response(JSON.stringify({
        name: 'projects/spoke-support-002/databases/(default)/documents/agent/instance',
        fields: { agent_name: { stringValue: 'Aria' }, role: { stringValue: 'support-specialist' } },
      }), { status: 200 });
    }
    if (u.includes('/projects/spoke-support-002/databases/(default)/documents/config/workspace_account')) {
      return new Response(JSON.stringify({
        name: 'projects/spoke-support-002/databases/(default)/documents/config/workspace_account',
        fields: { account: { stringValue: 'support@example.com' } },
      }), { status: 200 });
    }
    return new Response(JSON.stringify({}), { status: 404 });
  };

  ctx.workspace = {
    getGmailProfile: async (mailbox) => {
      if (mailbox === 'support@example.com') {
        return { emailAddress: 'support@example.com', messagesTotal: 42 };
      }
      throw new Error('Mailbox not delegated');
    },
  };

  const discovered = await discoverParacleteAgents(ctx, { refresh: true, probeMailboxes: true });
  assert.equal(discovered.availableCount, 2);
  assert.equal(discovered.connectedCount, 0);
  assert.equal(discovered.agents.some((a) => a.projectId === 'curator-host-001'), false);

  const support = discovered.agents.find((a) => a.projectId === 'spoke-support-002');
  assert.ok(support);
  assert.equal(support.agentName, 'Aria');
  assert.equal(support.mailbox, 'support@example.com');
  assert.equal(support.mailboxVerified, true);
  assert.equal(support.defaultCategory, 'customer');
  assert.equal(support.defaultLayer, 'pulse');
  assert.equal(support.connected, false);

  const admin = { type: 'human', email: 'admin@example.com', role: 'admin' };
  const connSingle = await connectDiscoveredAgent(ctx, {
    projectId: support.projectId,
    agentName: support.agentName,
    agentRole: support.agentRole,
    mailbox: support.mailbox,
  }, admin);
  assert.equal(connSingle.ok, true);
  assert.equal(connSingle.connectedCount, 1);
  assert.equal(connSingle.feeder.id, 'feeder_agent_spoke-support-002');
  assert.equal(connSingle.feeder.kind, 'agent_mailbox');

  const afterSingle = await discoverParacleteAgents(ctx, { refresh: false, probeMailboxes: false });
  assert.equal(afterSingle.connectedCount, 1);
  assert.equal(afterSingle.agents.find((a) => a.projectId === 'spoke-support-002').connected, true);
  assert.equal(afterSingle.agents.find((a) => a.projectId === 'spoke-exec-003').connected, false);

  const connAll = await connectDiscoveredAgent(ctx, { connectAll: true }, admin);
  assert.equal(connAll.connectedCount, 1);
  assert.equal(connAll.feeders[0].kind, 'spoke_agent');
  assert.equal(connAll.feeders[0].id, 'feeder_agent_spoke-exec-003');

  // Verify two-way Hub spoke authorization was persisted in org_settings and spoke_principals
  const orgAfter = await ctx.db.read('org_settings/default');
  assert.ok(orgAfter.allowedSpokeProjects.includes('spoke-support-002'));
  assert.ok(orgAfter.allowedSpokeProjects.includes('spoke-exec-003'));
  const spokeSa = await ctx.db.read(`spoke_principals/${`paraclete-agent@${'spoke-support-002'}.iam.gserviceaccount.com`}`);
  assert.equal(spokeSa.active, true);

  // Warm cache-only discovery makes zero remote fetch calls when refresh=false
  ctx.fetch = async (url) => {
    throw new Error(`Unexpected network fetch on warm cache: ${url}`);
  };
  ctx.workspace = {
    getGmailProfile: async (m) => {
      throw new Error(`Unexpected Gmail probe on warm cache: ${m}`);
    },
  };
  const warmCached = await discoverParacleteAgents(ctx, { refresh: false, probeMailboxes: false });
  assert.equal(warmCached.availableCount, 2);
  assert.equal(warmCached.connectedCount, 2);
});

test('chunkDocumentText indexes long executed contracts beyond 24 sections up to 64 chunks', async () => {
  const { chunkDocumentText } = await import('../lib/desk-core/company-knowledge.mjs');
  const sections = [];
  for (let i = 1; i <= 40; i += 1) {
    sections.push(`## Section ${i}\n${'Agreement clause text describing obligations and terms. '.repeat(3)}`);
  }
  const res = chunkDocumentText(sections.join('\n\n'));
  assert.equal(res.chunks.length, 40);
});

test('cleanupSimulationAll clears simulation kb_discovered_agents records', async () => {
  const ctx = makeTestCtx();
  await ctx.db.write('kb_discovered_agents/agent_sim-01', {
    id: 'agent_sim-01',
    projectId: 'sim-01',
    agentName: 'Sim Agent',
    isSimulation: true,
  });
  await ctx.db.write('kb_feeders/feeder_agent_sim-01', {
    id: 'feeder_agent_sim-01',
    spokeProjectId: 'sim-01',
    isSimulation: true,
  });

  const res = await cleanupSimulationAll(ctx);
  assert.equal(res.deleted.kb_discovered_agents, 1);
  assert.equal(res.deleted.kb_feeders, 1);
});
