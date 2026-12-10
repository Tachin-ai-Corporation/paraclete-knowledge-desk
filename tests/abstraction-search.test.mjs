import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeTestCtx } from './fake-db.mjs';
import {
  abstractDocument,
  inferKnowledgeLayer,
  promotePulseToCore,
  searchCompanyKnowledge,
  upsertCompanyPrecedent,
  upsertCompanySource,
} from '../lib/desk-core/company-knowledge.mjs';

test('dual-layer abstraction, faceted search, and Pulse-to-Core promotion work end-to-end', async () => {
  const ctx = makeTestCtx();

  assert.equal(inferKnowledgeLayer({ title: 'Weekly Engineering Release Notes', originApp: 'agent_feeder' }), 'pulse');
  assert.equal(inferKnowledgeLayer({ title: 'Encryption Security Policy', originApp: 'drive_watch' }), 'core');

  const abs = abstractDocument(
    '# Deployment Standard\nWe enforce strict TLS 1.3 and key rotation.\n- Production KMS keys rotate every 90 days.\n- Critical incidents must be reported within 24 hours.',
    { title: 'Deployment Standard', category: 'security', knowledgeLayer: 'core' },
  );
  assert.ok(abs.abstract.includes('TLS 1.3'));
  assert.equal(abs.keyFacts.length >= 2, true);
  assert.ok(abs.keywords.includes('deployment'));

  await upsertCompanySource(ctx, {
    title: 'Cloud Security Standard',
    category: 'security',
    knowledgeLayer: 'core',
    content: '# Encryption\nAll Cloud KMS keys rotate every 90 days.',
  });

  const pulse = await upsertCompanySource(ctx, {
    title: 'Weekly Support Digest: EU SSO Rollout',
    category: 'customer',
    knowledgeLayer: 'pulse',
    originType: 'agent_feeder',
    originAgent: 'Support Specialist',
    content: '# Support Trends\n- SSO onboarding SLA dropped to 4 hours for enterprise workspaces.',
  });

  await upsertCompanyPrecedent(ctx, {
    question: 'Does customer traffic use TLS 1.3?',
    approvedAnswer: 'Yes, TLS 1.3 is enforced on all external endpoints.',
    category: 'security',
  });

  const pulseOnly = await searchCompanyKnowledge(ctx, { query: 'SSO SLA', layer: 'pulse', includeFacets: true });
  assert.equal(pulseOnly.hits.length, 1);
  assert.equal(pulseOnly.hits[0].knowledgeLayer, 'pulse');
  assert.equal(pulseOnly.facets.byLayer.pulse, 1);

  const coreOnly = await searchCompanyKnowledge(ctx, { query: 'KMS 90 days', layer: 'core' });
  assert.equal(coreOnly.length, 1);
  assert.equal(coreOnly[0].knowledgeLayer, 'core');

  const promoted = await promotePulseToCore(ctx, pulse.id, { promotedBy: 'curator@example.com' });
  assert.equal(promoted.knowledgeLayer, 'core');
  assert.ok(promoted.tags.includes('promoted-from-pulse'));
});
