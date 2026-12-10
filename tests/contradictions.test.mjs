import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeTestCtx } from './fake-db.mjs';
import { upsertCompanyPrecedent, upsertCompanySource } from '../lib/desk-core/company-knowledge.mjs';
import { reportContradiction } from '../lib/kb/contradictions.mjs';
import { decideReview } from '../lib/kb/reviews.mjs';
import { upsertChase } from '../lib/kb/chases.mjs';
import { reconcileWatchedSources } from '../lib/kb/sync.mjs';

const agent = { type: 'agent', email: 'curator@example.com', role: 'agent' };
const admin = { type: 'human', email: 'admin@example.com', role: 'admin' };

test('contradictions, owner chase confirmation, and stale reconcile gate work end to end', async () => {
  const ctx = makeTestCtx();
  const src = await upsertCompanySource(ctx, {
    id: 'src_sec',
    title: 'Security Posture',
    category: 'security',
    ownerEmail: 'sec-owner@example.com',
    freshnessDays: 90,
    verifiedAt: '2026-01-01T00:00:00.000Z',
    driveModifiedTime: '2026-01-01T00:00:00.000Z',
    content: '# Breach SLA\nConfirmed incidents are reported within 24 hours.',
  });
  const prec = await upsertCompanyPrecedent(ctx, {
    id: 'prec_sla',
    category: 'security',
    question: 'What is our breach notification SLA?',
    approvedAnswer: 'Confirmed incidents are reported within 48 hours.',
  });

  const rep = await reportContradiction(ctx, {
    sourceId: src.id,
    sourceTitle: src.title,
    precedentId: prec.id,
    precedentQuestion: prec.question,
    severity: 'high',
    sourceClaim: '24 hours',
    precedentClaim: '48 hours',
    explanation: 'Security Posture tightened SLA from 48 hours to 24 hours.',
    proposedAnswer: 'Confirmed incidents are reported within 24 hours.',
    stageReview: true,
  }, agent);

  assert.equal(rep.conflict.status, 'open');
  assert.ok(rep.review?.id);

  const res = await decideReview(ctx, rep.review.id, { optionId: rep.review.options[0].id }, admin);
  assert.equal(res.precedent.approvedAnswer, 'Confirmed incidents are reported within 24 hours.');
  assert.equal((await ctx.db.read(`kb_contradictions/${rep.conflict.id}`)).status, 'resolved');

  // Reconcile opens chase for stale source without Drive mailbox
  const rec = await reconcileWatchedSources(ctx, { actor: admin });
  assert.equal(rec.staleChasesOpened, 1);

  const chases = await ctx.db.listCollection('kb_owner_chases');
  assert.equal(chases.length, 1);
  await upsertChase(ctx, { id: chases[0].id, sourceId: src.id, ownerEmail: 'sec-owner@example.com', status: 'confirmed_current' }, agent);
  const refreshed = await ctx.defaultDb.read(`company_sources/${src.id}`);
  assert.match(refreshed.verifiedAt, /^2026-12-10/);
});
