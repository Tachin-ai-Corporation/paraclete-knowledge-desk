import test from 'node:test';
import assert from 'node:assert/strict';
import { ConflictError } from '../lib/desk-core/firestore.mjs';
import { createSecretManagerClient } from '../lib/desk-core/secrets.mjs';
import { createVantaClient } from '../lib/kb/vanta-client.mjs';
import {
  categorizeVantaPolicy,
  connectVanta,
  disconnectVanta,
  getVantaStatus,
  renderVantaDocumentsDoc,
  renderVantaFrameworkDoc,
  renderVantaPolicyDoc,
  renderVantaPulseDoc,
  renderVantaVendorsDoc,
  syncVantaConnector,
  updateVantaSettings,
} from '../lib/kb/vanta-sync.mjs';

function makeStore() {
  const docs = new Map();
  let tick = 1;
  return {
    docs,
    db: {
      projectId: 'bob-hub',
      async read(p) {
        return docs.has(p) ? structuredClone(docs.get(p)) : null;
      },
      async write(p, d) {
        const rec = { ...structuredClone(d), id: d?.id || p.split('/').pop(), _updateTime: `t${tick++}` };
        docs.set(p, rec);
        return structuredClone(rec);
      },
      async createOnly(p, d) {
        if (docs.has(p)) throw new ConflictError('Exists');
        return this.write(p, d);
      },
      async updateIfUnmodified(p, d) {
        return this.write(p, d);
      },
      async remove(p) {
        docs.delete(p);
      },
      async listCollection(col) {
        const prefix = `${col}/`;
        return [...docs.entries()].filter(([k]) => k.startsWith(prefix)).map(([, v]) => structuredClone(v));
      },
    },
  };
}

function makeMemorySecrets() {
  const bag = new Map();
  return {
    bag,
    async putSecretValue(id, val) { bag.set(id, String(val)); return { secretId: id }; },
    async getSecretValue(id) { return bag.has(id) ? bag.get(id) : null; },
    async deleteSecret(id) { const had = bag.delete(id); return { deleted: had }; },
  };
}

test('Secret Manager REST client creates secret on 404, stores version, decodes base64, and deletes cleanly', async () => {
  const calls = [];
  const sm = createSecretManagerClient({
    projectId: 'hub-1',
    getAccessToken: async () => 'gcp-tok',
    fetch: async (url, init = {}) => {
      calls.push({ url: String(url), method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : null });
      const u = String(url);
      if (u.endsWith('/secrets/my-sec') && (!init.method || init.method === 'GET')) {
        return new Response('{}', { status: 404 });
      }
      if (u.includes('?secretId=my-sec') && init.method === 'POST') {
        return new Response('{"name":"projects/hub-1/secrets/my-sec"}', { status: 200 });
      }
      if (u.endsWith('/secrets/my-sec:addVersion')) {
        return new Response('{"name":"projects/hub-1/secrets/my-sec/versions/1"}', { status: 200 });
      }
      if (u.endsWith('/versions/latest:access')) {
        return new Response(JSON.stringify({
          payload: { data: Buffer.from('vcs_super_secret', 'utf8').toString('base64') },
        }), { status: 200 });
      }
      if (u.endsWith('/secrets/my-sec') && init.method === 'DELETE') {
        return new Response('{}', { status: 200 });
      }
      return new Response('{}', { status: 500 });
    },
  });

  await sm.putSecretValue('my-sec', 'vcs_super_secret');
  const val = await sm.getSecretValue('my-sec');
  assert.equal(val, 'vcs_super_secret');
  const del = await sm.deleteSecret('my-sec');
  assert.equal(del.deleted, true);
  assert.ok(calls.some((c) => c.method === 'POST' && c.url.includes(':addVersion')));
});

test('Vanta client exchanges one OAuth token, follows cursor pagination, and degrades gracefully on 403', async () => {
  let tokenCalls = 0;
  const client = createVantaClient({
    clientId: 'vci_1234567890',
    clientSecret: 'vcs_secret_xyz',
    fetch: async (url, init = {}) => {
      const u = String(url);
      if (u === 'https://api.vanta.com/oauth/token') {
        tokenCalls += 1;
        return new Response(JSON.stringify({ access_token: 'vat_live_1', expires_in: 3600 }), { status: 200 });
      }
      assert.equal(init.headers.Authorization, 'Bearer vat_live_1');
      if (u.includes('/v1/policies') && !u.includes('pageCursor=')) {
        return new Response(JSON.stringify({
          results: {
            data: [{ id: 'pol_1', name: 'Data Retention Policy', content: 'Retain logs 90 days.' }],
            pageInfo: { hasNextPage: true, endCursor: 'cur_2' },
          },
        }), { status: 200 });
      }
      if (u.includes('/v1/policies') && u.includes('pageCursor=cur_2')) {
        return new Response(JSON.stringify({
          results: {
            data: [{ id: 'pol_2', name: 'Access Control Policy', content: 'MFA enforced.' }],
            pageInfo: { hasNextPage: false, endCursor: '' },
          },
        }), { status: 200 });
      }
      if (u.includes('/v1/vulnerabilities')) {
        return new Response(JSON.stringify({ message: 'Forbidden for plan' }), { status: 403 });
      }
      return new Response(JSON.stringify({ results: { data: [], pageInfo: { hasNextPage: false } } }), { status: 200 });
    },
  });

  const pols = await client.listPolicies();
  const vulns = await client.listVulnerabilities();
  assert.equal(tokenCalls, 1);
  assert.equal(pols.ok, true);
  assert.equal(pols.items.length, 2);
  assert.equal(vulns.unavailable, true);
  assert.equal(vulns.items.length, 0);
});

test('Vanta renderers map policies, frameworks, vendors, documents, and pulse into structured Markdown', () => {
  assert.equal(categorizeVantaPolicy({ name: 'GDPR Privacy & Data Retention Policy' }), 'privacy');
  assert.equal(categorizeVantaPolicy({ name: 'Acceptable Use & Code of Conduct' }), 'legal');
  assert.equal(categorizeVantaPolicy({ name: 'IT Asset & Onboarding Policy' }), 'operations');

  const polDoc = renderVantaPolicyDoc({
    id: 'pol_sec',
    name: 'Information Security Policy',
    status: 'approved',
    version: '3.1',
    ownerEmail: 'security@example.com',
    content: 'All laptops use full-disk encryption and SSO.',
  });
  assert.equal(polDoc.id, 'src_vanta_policy_pol_sec');
  assert.equal(polDoc.knowledgeLayer, 'core');
  assert.equal(polDoc.category, 'security');
  assert.match(polDoc.content, /full-disk encryption/);

  const fwDoc = renderVantaFrameworkDoc(
    { id: 'soc2', displayName: 'SOC 2 Type II', completionPercentage: 96, numControlsCompleted: 48, numControlsTotal: 50 },
    [{ id: 'ctrl_1', name: 'Access Reviews Quarterly', status: 'completed', frameworks: ['soc2'], ownerEmail: 'ops@example.com' }],
  );
  assert.equal(fwDoc.id, 'src_vanta_framework_soc2');
  assert.match(fwDoc.content, /96%/);
  assert.match(fwDoc.content, /Access Reviews Quarterly/);

  // Controls fetched from /v1/frameworks/{id}/controls render even without inline frameworks array
  const fwDirect = renderVantaFrameworkDoc(
    { id: 'hipaa', displayName: 'HIPAA' },
    [{ id: 'ctrl_h1', name: 'BAA Coverage', status: { displayName: 'PASSING' }, domain: { name: 'Privacy' } }],
  );
  assert.match(fwDirect.content, /BAA Coverage.*PASSING · Privacy/);

  // Title-first policy categorization avoids misfiring on boilerplate compliance words in description
  assert.equal(
    categorizeVantaPolicy({
      name: 'Information Security Policy',
      description: 'Establishes security rules for contractual and legal compliance obligations.',
    }),
    'security',
  );

  // Nested vendor category object renders cleanly instead of [object Object]
  const vDoc = renderVantaVendorsDoc([
    { id: 'v1', name: 'Cloudflare', riskLevel: 'HIGH', category: { displayName: 'Cloud CDN' }, status: { name: 'MANAGED' }, isSubprocessor: true, ownerEmail: 'infra@example.com' },
  ]);
  assert.equal(vDoc.category, 'privacy');
  assert.match(vDoc.content, /Cloudflare.*Cloud CDN \| MANAGED/);
  assert.doesNotMatch(vDoc.content, /\[object Object\]/);

  const docsCatalog = renderVantaDocumentsDoc([
    { id: 'd1', title: 'SOC 2 Bridge Letter', status: 'uploaded', url: 'https://app.vanta.com/documents/d1' },
  ]);
  assert.match(docsCatalog.content, /SOC 2 Bridge Letter/);

  const pulse = renderVantaPulseDoc({
    tests: [
      { id: 't1', name: 'MFA on GitHub', status: 'NEEDS_ATTENTION', failingEntitiesCount: 1 },
      { id: 't2', name: 'Old Deactivated Check', status: 'DEACTIVATED', failingEntitiesCount: 5 },
    ],
    vulnerabilities: [
      { id: 'v_high', name: 'CVE-2026-0002', severity: 'HIGH', packageName: 'openssl' },
      { id: 'v_crit', name: 'CVE-2026-0001', severity: 'CRITICAL', packageName: 'libcurl' },
    ],
    vulnerabilitiesAvailable: true,
  });
  assert.equal(pulse.knowledgeLayer, 'pulse');
  assert.match(pulse.content, /MFA on GitHub/);
  assert.doesNotMatch(pulse.content, /Old Deactivated Check/);
  assert.match(pulse.content, /1 Critical, 1 High/);
});

test('connectVanta, Trusted Canon auto-publish, SHA-256 idempotency, drift wake, lock, and disconnect work end-to-end', async () => {
  const desk = makeStore();
  const def = makeStore();
  const secrets = makeMemorySecrets();
  let policyBody = 'Rotate production keys every 90 days.';
  let clock = Date.parse('2026-12-12T12:00:00Z');

  const ctx = {
    config: { projectId: 'bob-hub' },
    db: desk.db,
    defaultDb: def.db,
    secrets,
    now: () => clock,
    createVantaClient: () => ({
      async probeStreams() {
        return {
          ok: true,
          streams: {
            policies: { available: true, sampleCount: 1 },
            frameworks: { available: true, sampleCount: 1 },
            vendors: { available: true, sampleCount: 1 },
            documents: { available: true, sampleCount: 1 },
            pulse: { available: true, sampleCount: 1 },
          },
        };
      },
      async listPolicies() {
        return {
          ok: true,
          unavailable: false,
          status: 200,
          items: [{ id: 'pol_keys', name: 'Key Management Policy', status: 'approved', ownerEmail: 'ciso@example.com', description: 'Short summary' }],
        };
      },
      async getPolicy(id) {
        return {
          ok: true,
          item: { id, content: policyBody },
        };
      },
      async listFrameworks() {
        return { ok: true, unavailable: false, status: 200, items: [{ id: 'soc2', displayName: 'SOC 2 Type II', completionPercentage: 98 }] };
      },
      async listFrameworkControls() {
        return { ok: true, unavailable: false, status: 200, items: [{ id: 'c1', name: 'KMS Rotation', status: 'completed' }] };
      },
      async listControls() {
        return { ok: true, unavailable: false, status: 200, items: [{ id: 'c1', name: 'KMS Rotation', status: 'completed', frameworks: ['soc2'] }] };
      },
      async listVendors() {
        return { ok: true, unavailable: false, status: 200, items: [{ id: 'ven_1', name: 'Acme Subprocessor', riskLevel: 'MEDIUM', isSubprocessor: true }] };
      },
      async listDocuments() {
        return { ok: true, unavailable: false, status: 200, items: [{ id: 'doc_1', title: 'Penetration Test 2026', status: 'OK' }] };
      },
      async listTests() {
        return { ok: true, unavailable: false, status: 200, items: [{ id: 't1', name: 'Backup Verification', status: 'OK' }] };
      },
      async listVulnerabilities() {
        return { ok: false, unavailable: true, status: 403, items: [] };
      },
    }),
  };

  // Seed wake endpoint so drift wake attempts hit ctx.fetch
  await def.db.write('config/settings', { agent_url: 'http://127.0.0.1:18789', intake_token: 'tok_test' });

  const conn = await connectVanta(ctx, {
    clientId: 'vci_abc123456789',
    clientSecret: 'vcs_super_secret_999',
  }, { email: 'admin@example.com', role: 'admin' });

  assert.equal(conn.connected, true);
  assert.equal(secrets.bag.get('vanta-client-secret'), 'vcs_super_secret_999');
  assert.equal(conn.sync.published, 5);
  assert.ok(def.docs.has('company_sources/src_vanta_policy_pol_keys'));
  assert.ok(def.docs.has('company_sources/src_vanta_pulse'));
  assert.equal(def.docs.get('company_sources/src_vanta_policy_pol_keys').knowledgeLayer, 'core');

  const status = await getVantaStatus(ctx);
  assert.equal(status.connected, true);
  assert.equal(JSON.stringify(status).includes('vcs_super_secret_999'), false);

  // Non-forced sync within interval skips cleanly
  const skipped = await syncVantaConnector(ctx, { force: false });
  assert.equal(skipped.skipped, true);
  assert.equal(skipped.reason, 'not_due');

  // Forced re-sync with identical content is zero-write idempotent
  clock += 5 * 60_000;
  const second = await syncVantaConnector(ctx, { force: true });
  assert.equal(second.unchanged, 5);
  assert.equal(second.published, 0);
  assert.equal(second.updated, 0);

  // Policy change updates existing Core source and wakes Curator for drift check
  policyBody = 'Rotate production keys every 30 days.';
  clock += 5 * 60_000;
  const third = await syncVantaConnector(ctx, { force: true });
  assert.equal(third.updated, 1);
  const wakeDocs = [...def.docs.entries()].filter(([k]) => k.startsWith('intake/i-knowledge-desk-vanta_drift_'));
  assert.equal(wakeDocs.length, 1);

  // Lease lock blocks overlapping concurrent sync
  const curFeeder = desk.docs.get('kb_feeders/feeder_vanta');
  desk.docs.set('kb_feeders/feeder_vanta', { ...curFeeder, syncLeaseUntil: new Date(clock + 60_000).toISOString() });
  const locked = await syncVantaConnector(ctx, { force: true });
  assert.equal(locked.skipped, true);
  assert.equal(locked.reason, 'sync_in_progress');
  desk.docs.set('kb_feeders/feeder_vanta', { ...curFeeder, syncLeaseUntil: '' });

  // Optional Curator Review mode routes changes into kb_submissions instead of auto-publishing
  await updateVantaSettings(ctx, { autoPublish: false }, { email: 'admin@example.com', role: 'admin' });
  policyBody = 'Rotate production keys every 14 days.';
  clock += 5 * 60_000;
  const fourth = await syncVantaConnector(ctx, { force: true });
  assert.equal(fourth.staged, 1);

  // Disconnect deletes secret & feeder config
  await disconnectVanta(ctx, { email: 'admin@example.com', role: 'admin' });
  assert.equal(secrets.bag.has('vanta-client-secret'), false);
  const finalStatus = await getVantaStatus(ctx);
  assert.equal(finalStatus.connected, false);
});

test('syncVantaConnector updates stale category/title metadata on unchanged sha256 without drift wake', async () => {
  const desk = makeStore();
  const def = makeStore();
  const secrets = makeMemorySecrets();
  const clock = Date.parse('2026-12-14T16:00:00.000Z');
  const ctx = {
    config: { projectId: 'bob-hub' },
    db: desk.db,
    defaultDb: def.db,
    secrets,
    now: () => clock,
    fetch: async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
    createVantaClient: () => ({
      async probeStreams() {
        return { ok: true, region: 'commercial', streams: { policies: { available: true, sampleCount: 1 } } };
      },
      async listPolicies() {
        return {
          ok: true,
          unavailable: false,
          status: 200,
          items: [{ id: 'pol_isp', name: 'Information Security Policy (AUP)', status: 'OK', description: 'Follow acceptable use rules.' }],
        };
      },
      async getPolicy() {
        return { ok: false, item: null };
      },
      async listFrameworks() { return { ok: true, unavailable: false, status: 200, items: [] }; },
      async listControls() { return { ok: true, unavailable: false, status: 200, items: [] }; },
      async listVendors() { return { ok: true, unavailable: false, status: 200, items: [] }; },
      async listDocuments() { return { ok: true, unavailable: false, status: 200, items: [] }; },
      async listTests() { return { ok: true, unavailable: false, status: 200, items: [] }; },
      async listVulnerabilities() { return { ok: true, unavailable: false, status: 200, items: [] }; },
    }),
  };

  await def.db.write('config/settings', { agent_url: 'http://127.0.0.1:18789', intake_token: 'tok_test' });
  await connectVanta(ctx, { clientId: 'vci_abc123456789', clientSecret: 'vcs_super_secret_999' }, { email: 'admin@example.com', role: 'admin' });

  // Simulate pre-v0.2.7 stale category while sha256 stays identical
  const cur = def.docs.get('company_sources/src_vanta_policy_pol_isp');
  assert.equal(cur.category, 'security');
  def.docs.set('company_sources/src_vanta_policy_pol_isp', { ...cur, category: 'legal' });

  const res = await syncVantaConnector(ctx, { force: true });
  assert.equal(res.updated, 1);
  assert.equal(def.docs.get('company_sources/src_vanta_policy_pol_isp').category, 'security');
  const wakeDocs = [...def.docs.entries()].filter(([k]) => k.startsWith('intake/i-knowledge-desk-vanta_drift_'));
  assert.equal(wakeDocs.length, 0);
});
