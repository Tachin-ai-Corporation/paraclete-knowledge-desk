// lib/kb/simulation.mjs: Complete cleanup helper deleting simulation entities (`isSimulation` or
// `[SIM]` / `SIM-SUB-*`) across both `knowledge-desk` and `(default)` Firestore databases.

import { newTraceId, recordAuditEvent } from '../desk-core/audit.mjs';

function isSimDoc(doc) {
  if (!doc || typeof doc !== 'object') return false;
  if (doc.isSimulation === true) return true;
  if (/^\[SIM\]/i.test(doc.title || '') || /^\[SIM\]/i.test(doc.question || '')) return true;
  if (/^SIM-SUB-/i.test(doc.submissionNumber || '')) return true;
  if (/^kb-sim-/i.test(doc.id || '') || /^kb-sim-/i.test(doc.thread_id || '')) return true;
  if (doc.source_meta?.isSimulation === true) return true;
  return false;
}

export async function cleanupSimulationAll(ctx, actor = { type: 'system', email: 'sim-cleanup@knowledge-desk', role: 'admin' }) {
  const deleted = {
    kb_submissions: 0,
    kb_reviews: 0,
    kb_contradictions: 0,
    kb_owner_chases: 0,
    kb_feeders: 0,
    kb_discovered_agents: 0,
    kb_engagements: 0,
    company_sources: 0,
    company_precedents: 0,
    company_concepts: 0,
    intake: 0,
    messages: 0,
    threads: 0,
  };

  for (const col of ['kb_submissions', 'kb_reviews', 'kb_contradictions', 'kb_owner_chases', 'kb_feeders', 'kb_discovered_agents', 'kb_engagements']) {
    const docs = await ctx.db.listCollection(col, { pageSize: 500 }).catch(() => []);
    for (const d of docs) {
      if (isSimDoc(d)) {
        await ctx.db.remove(`${col}/${d.id}`).catch(() => {});
        deleted[col] += 1;
      }
    }
  }
  await ctx.db.remove('counters/sim_submissions').catch(() => {});

  for (const col of ['company_sources', 'company_precedents', 'company_concepts', 'intake', 'messages', 'threads']) {
    const docs = await ctx.defaultDb.listCollection(col, { pageSize: 500 }).catch(() => []);
    for (const d of docs) {
      if (isSimDoc(d)) {
        await ctx.defaultDb.remove(`${col}/${d.id}`).catch(() => {});
        deleted[col] += 1;
      }
    }
  }

  await recordAuditEvent(ctx, {
    traceId: newTraceId(),
    action: 'simulation.cleanup',
    summary: `Cleaned simulation records: ${JSON.stringify(deleted)}`,
    actor,
    tags: ['SIM_CLEANUP'],
  });

  return { ok: true, deleted };
}
