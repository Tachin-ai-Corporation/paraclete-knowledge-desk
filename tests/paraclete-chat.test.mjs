import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeTestCtx } from './fake-db.mjs';
import { stageReview } from '../lib/kb/reviews.mjs';
import { listCopilotMessages, sendCopilotMessage, stripContextEnvelope } from '../lib/desk-core/paraclete-chat.mjs';

const human = { type: 'human', email: 'curator@example.com', displayName: 'Curator', role: 'admin' };
const agent = { type: 'agent', email: 'agent@example.com', role: 'agent' };

test('Copilot chat injects review context into (default)/messages and strips it on display', async () => {
  const ctx = makeTestCtx();
  const { review } = await stageReview(ctx, {
    actionType: 'publish_new_precedent',
    title: 'Data Residency Q&A',
    executiveSummary: 'US-Central1 hosting.',
    sanitizedProposal: { category: 'security', question: 'Where is data hosted?', approvedAnswer: 'US-Central1.' },
  }, agent);

  const sent = await sendCopilotMessage(ctx, human, {
    text: 'Please reclassify this under privacy.',
    context: { page: 'review', reviewId: review.id },
  });
  assert.equal(sent.thread_id, `kb-rev-${review.id}`);
  assert.equal(sent.message.text, 'Please reclassify this under privacy.');

  const rawMessages = await ctx.defaultDb.listCollection('messages');
  assert.equal(rawMessages.length, 1);
  assert.match(rawMessages[0].text, /<knowledge_desk_context>/);
  assert.equal(stripContextEnvelope(rawMessages[0].text), 'Please reclassify this under privacy.');

  const listed = await listCopilotMessages(ctx, human, { context: { reviewId: review.id } });
  assert.equal(listed.messages.length, 1);
  assert.equal(listed.messages[0].text, 'Please reclassify this under privacy.');
});
