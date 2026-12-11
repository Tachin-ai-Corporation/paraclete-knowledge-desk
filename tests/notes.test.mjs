import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeTestCtx } from './fake-db.mjs';
import {
  addKnowledgeNote,
  deleteKnowledgeNote,
  getCompanySource,
  listCompanyPrecedents,
  searchCompanyKnowledge,
  upsertCompanyPrecedent,
  upsertCompanySource,
} from '../lib/desk-core/company-knowledge.mjs';

test('per-item notes attach cleanly to sources & precedents, survive upserts, and are searchable', async () => {
  const ctx = makeTestCtx();
  const src = await upsertCompanySource(ctx, {
    id: 'src_policy_1',
    title: 'Production Security Standard',
    category: 'security',
    knowledgeLayer: 'core',
    content: '# Encryption\nAll customer data at rest uses AES-256.',
  });

  const added = await addKnowledgeNote(ctx, {
    itemId: src.id,
    kind: 'source',
    text: 'Verified with Security Lead for Q4 renewal cycle; caveat: legacy export bucket rotates next month.',
    author: { email: 'reviewer@example.com', name: 'Reviewer' },
  });
  assert.equal(added.notes.length, 1);

  // Upserting the source again preserves existing notes when input.notes is omitted
  const reUpserted = await upsertCompanySource(ctx, {
    id: src.id,
    title: 'Production Security Standard',
    category: 'security',
    knowledgeLayer: 'core',
    content: '# Encryption\nAll customer data at rest uses AES-256 and TLS 1.3 in transit.',
  });
  assert.equal(reUpserted.notes.length, 1);

  const fetched = await getCompanySource(ctx, src.id);
  assert.equal(fetched.noteCount, 1);
  assert.match(fetched.notes[0].text, /legacy export bucket/);

  const searchHits = await searchCompanyKnowledge(ctx, { query: 'legacy export bucket' });
  assert.equal(searchHits.length, 1);
  assert.equal(searchHits[0].noteCount, 1);

  // Third party non-admin cannot delete another user's note
  await assert.rejects(
    () => deleteKnowledgeNote(ctx, {
      itemId: src.id,
      kind: 'source',
      noteId: added.note.id,
      actor: { email: 'other@example.com', role: 'submitter' },
    }),
    (err) => err.status === 403,
  );

  // Precedent notes also work and persist across precedent updates
  const prec = await upsertCompanyPrecedent(ctx, {
    id: 'prec_1',
    category: 'legal',
    question: 'What is our liability cap?',
    approvedAnswer: '12 months of fees.',
  });
  const precNote = await addKnowledgeNote(ctx, {
    itemId: prec.id,
    kind: 'precedent',
    text: 'Do not cite for healthcare BAA addenda without counsel sign-off.',
    author: { email: 'counsel@example.com', role: 'curator' },
  });
  assert.equal(precNote.notes.length, 1);

  await upsertCompanyPrecedent(ctx, {
    id: prec.id,
    category: 'legal',
    question: 'What is our liability cap?',
    approvedAnswer: '12 months of fees paid prior to the claim.',
  });
  const precs = await listCompanyPrecedents(ctx);
  assert.equal(precs[0].noteCount, 1);

  // Author or admin can delete note
  const afterDel = await deleteKnowledgeNote(ctx, {
    itemId: src.id,
    kind: 'source',
    noteId: added.note.id,
    actor: { email: 'admin@example.com', role: 'admin' },
  });
  assert.equal(afterDel.notes.length, 0);
});
