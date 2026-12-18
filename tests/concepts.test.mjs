import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeTestCtx } from './fake-db.mjs';
import {
  applyConceptsToExistingKnowledge,
  expandQueryWithConcepts,
  isProtectedDocument,
  listCompanyConcepts,
  normalizeTextWithConcepts,
  retireCompanyConcept,
  searchCompanyKnowledge,
  upsertCompanyConcept,
  upsertCompanyPrecedent,
  upsertCompanySource,
} from '../lib/desk-core/company-knowledge.mjs';
import { createSubmission } from '../lib/kb/submissions.mjs';
import { decideReview, stageReview } from '../lib/kb/reviews.mjs';
import { cleanupSimulationAll } from '../lib/kb/simulation.mjs';

const admin = { type: 'human', email: 'curator@example.com', role: 'admin' };
const agent = { type: 'agent', email: 'curator-agent@example.com', role: 'agent' };

test('concept CRUD supports deterministic IDs, updates, filtering, and retirement', async () => {
  const ctx = makeTestCtx();
  const created = await upsertCompanyConcept(ctx, {
    canonical: 'acme-cloud',
    aliases: ['AcmeCloud', 'Acme Cloud', 'acme-cloud'],
    kind: 'product',
    mode: 'auto_normalize',
    category: 'product',
    definition: 'Primary managed platform name.',
  }, admin);
  assert.ok(created.id.startsWith('con_'));
  assert.deepEqual(created.aliases, ['AcmeCloud', 'Acme Cloud']);

  const updated = await upsertCompanyConcept(ctx, {
    canonical: 'acme-cloud',
    aliases: 'AcmeCloud, Acme Cloud, AcmePlatform',
    kind: 'product',
    category: 'product',
  }, admin);
  assert.equal(updated.id, created.id);
  assert.deepEqual(updated.aliases, ['AcmeCloud', 'Acme Cloud', 'AcmePlatform']);

  await upsertCompanyConcept(ctx, {
    canonical: 'Zero Trust Perimeter',
    aliases: ['ZTP'],
    kind: 'acronym',
    category: 'security',
  }, admin);

  const productOnly = await listCompanyConcepts(ctx, { kind: 'product' });
  assert.equal(productOnly.length, 1);
  assert.equal(productOnly[0].canonical, 'acme-cloud');

  await retireCompanyConcept(ctx, created.id, { reason: 'Replaced by new taxonomy', actor: admin });
  const active = await listCompanyConcepts(ctx);
  assert.equal(active.length, 1);
  assert.equal(active[0].canonical, 'Zero Trust Perimeter');
  const all = await listCompanyConcepts(ctx, { includeRetired: true });
  assert.equal(all.length, 2);
});

test('normalizeTextWithConcepts protects URLs, emails, code blocks, word boundaries, and legal contracts', () => {
  const concepts = [
    {
      id: 'con_1',
      canonical: 'acme-cloud',
      aliases: ['AcmeCloud', 'Acme Cloud'],
      kind: 'product',
      mode: 'auto_normalize',
      caseSensitive: false,
    },
    {
      id: 'con_2',
      canonical: 'SignalGate',
      aliases: ['LegacyGate'],
      kind: 'term',
      mode: 'flag_only',
    },
  ];

  const sample = [
    'AcmeCloud and Acme-Cloud power our workflow, plus AcmeCloud\'s API.',
    'Do not mangle myAcmeCloud2 or myAcmeCloud.',
    'Visit https://AcmeCloud.example.com/docs or email AcmeCloud@example.com.',
    'Inline code `AcmeCloud.init()` stays intact.',
    '```js\nconst svc = "AcmeCloud";\n```',
    'LegacyGate remains flagged without rewrite.',
  ].join('\n');

  const res = normalizeTextWithConcepts(sample, concepts, { category: 'product', title: 'Platform Guide' });
  assert.ok(res.text.includes('acme-cloud and acme-cloud power our workflow, plus acme-cloud\'s API.'));
  assert.ok(res.text.includes('myAcmeCloud2 or myAcmeCloud.'));
  assert.ok(res.text.includes('https://AcmeCloud.example.com/docs'));
  assert.ok(res.text.includes('AcmeCloud@example.com'));
  assert.ok(res.text.includes('`AcmeCloud.init()`'));
  assert.ok(res.text.includes('const svc = "AcmeCloud";'));
  assert.ok(res.text.includes('LegacyGate remains flagged'));
  assert.equal(res.totalReplacements, 3);
  assert.equal(res.totalFlags, 1);
  assert.equal(res.flags[0].reason, 'flag_only');

  assert.equal(isProtectedDocument({ category: 'legal', title: 'Executed MSA - Client Alpha' }), true);
  assert.equal(isProtectedDocument({ category: 'legal', title: 'Standard MSA Template' }), true);
  assert.equal(isProtectedDocument({ category: 'legal', title: 'Legal Negotiation Playbook' }), false);

  const contractRes = normalizeTextWithConcepts('AcmeCloud agrees to provide services.', concepts, {
    category: 'legal',
    title: 'Signed Customer Agreement 2026',
  });
  assert.equal(contractRes.text, 'AcmeCloud agrees to provide services.');
  assert.equal(contractRes.totalReplacements, 0);
  assert.equal(contractRes.totalFlags, 1);
  assert.equal(contractRes.protectedDoc, true);
  assert.equal(contractRes.flags[0].reason, 'protected_document');
});

test('upsert normalization, alias-expanded search, review provenance preservation, publish_concept, and backfill work end-to-end', async () => {
  const ctx = makeTestCtx();

  // 1. Ingest a dirty source & dirty pending review BEFORE concept exists (simulate pre-rule corpus)
  const legacySrc = await upsertCompanySource(ctx, {
    title: 'AcmeCloud Architecture Overview',
    category: 'product',
    knowledgeLayer: 'core',
    content: '# Overview\n- AcmeCloud processes webhooks with < 50ms latency.',
  });
  assert.equal(legacySrc.title, 'AcmeCloud Architecture Overview');

  const legacyPrec = await upsertCompanyPrecedent(ctx, {
    question: 'Does AcmeCloud encrypt backups?',
    approvedAnswer: 'Yes, AcmeCloud encrypts all backups with KMS.',
    category: 'security',
  });

  const { submission } = await createSubmission(ctx, {
    kind: 'source_doc',
    originApp: 'manual',
    isSimulation: true,
    rawPayload: {
      title: 'AcmeCloud Weekly Engineering Update',
      category: 'product',
      knowledgeLayer: 'pulse',
      contentPreview: 'AcmeCloud shipped v2.',
    },
  }, admin);
  const { review: dirtyReview } = await stageReview(ctx, {
    submissionId: submission.id,
    actionType: 'publish_pulse_update',
    title: 'AcmeCloud Weekly Engineering Update',
    executiveSummary: 'AcmeCloud engineering note.',
    sanitizedProposal: {
      title: 'AcmeCloud Weekly Engineering Update',
      category: 'product',
      knowledgeLayer: 'pulse',
      content: 'AcmeCloud shipped v2.',
    },
  }, agent);

  // 2. Teach Bob a new concept via 1-click publish_concept review (no submissionId required)
  const { review: conceptRev } = await stageReview(ctx, {
    actionType: 'publish_concept',
    isSimulation: true,
    title: 'acme-cloud',
    executiveSummary: 'Normalize product naming from brand guide.',
    sanitizedProposal: {
      canonical: 'acme-cloud',
      aliases: ['AcmeCloud', 'Acme Cloud'],
      kind: 'product',
      mode: 'auto_normalize',
      category: 'product',
      definition: 'Official lowercase platform product name.',
    },
  }, agent);
  const conceptDecision = await decideReview(ctx, conceptRev.id, { optionId: conceptRev.recommendedOptionId }, admin);
  assert.equal(conceptDecision.ok, true);
  assert.equal(conceptDecision.concept.canonical, 'acme-cloud');

  // 3. Dry-run and live backfill across existing corpus + pending review while keeping rawPayload untouched
  const dry = await applyConceptsToExistingKnowledge(ctx, { actor: admin, dryRun: true });
  assert.equal(dry.sourcesUpdated, 1);
  assert.equal(dry.precedentsUpdated, 1);
  assert.equal(dry.pendingReviewsUpdated, 1);

  const applied = await applyConceptsToExistingKnowledge(ctx, { actor: admin, dryRun: false });
  assert.equal(applied.sourcesUpdated, 1);
  assert.equal(applied.precedentsUpdated, 1);
  assert.equal(applied.pendingReviewsUpdated, 1);
  assert.ok(applied.totalReplacements >= 6);

  // Raw submission provenance MUST remain completely untouched
  const rawSubAfter = await ctx.db.read(`kb_submissions/${submission.id}`);
  assert.equal(rawSubAfter.rawPayload.title, 'AcmeCloud Weekly Engineering Update');
  assert.equal(rawSubAfter.rawPayload.contentPreview, 'AcmeCloud shipped v2.');

  // Staged review was cleaned and carries normalizationsApplied, and publishing preserves it
  const cleanedRev = await ctx.db.read(`kb_reviews/${dirtyReview.id}`);
  assert.equal(cleanedRev.title, 'acme-cloud Weekly Engineering Update');
  assert.equal(cleanedRev.sanitizedProposal.content, 'acme-cloud shipped v2.');
  assert.ok(cleanedRev.normalizationsApplied.totalReplacements >= 3);

  const pubDecision = await decideReview(ctx, dirtyReview.id, { optionId: dirtyReview.recommendedOptionId }, admin);
  assert.equal(pubDecision.ok, true);
  assert.equal(pubDecision.source.title, 'acme-cloud Weekly Engineering Update');
  assert.ok(pubDecision.source.normalizationsApplied.totalReplacements >= 3);

  // 4. Querying by polluted alias expands & finds cleaned canon!
  const expanded = expandQueryWithConcepts('AcmeCloud webhooks', await listCompanyConcepts(ctx));
  assert.ok(expanded.expandedQuery.includes('acme-cloud'));

  const hits = await searchCompanyKnowledge(ctx, { query: 'AcmeCloud webhooks' });
  assert.ok(hits.some((h) => h.id === legacySrc.id && h.title === 'acme-cloud Architecture Overview'));

  const precHits = await searchCompanyKnowledge(ctx, { query: 'AcmeCloud backups', kind: 'precedents' });
  assert.equal(precHits.length, 1);
  assert.equal(precHits[0].id, legacyPrec.id);
  assert.ok(precHits[0].title.includes('acme-cloud'));

  const cleanup = await cleanupSimulationAll(ctx, admin);
  assert.equal(cleanup.ok, true);
  assert.equal(cleanup.deleted.company_concepts, 1);
});
