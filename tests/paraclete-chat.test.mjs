import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeTestCtx } from './fake-db.mjs';
import { stageReview } from '../lib/kb/reviews.mjs';
import {
  listCopilotMessages,
  readCopilotPresence,
  sendCopilotMessage,
  stripContextEnvelope,
} from '../lib/desk-core/paraclete-chat.mjs';

const human = { type: 'human', email: 'curator@example.com', displayName: 'Curator', role: 'admin' };
const agent = { type: 'agent', email: 'agent@example.com', role: 'agent' };

test('Copilot chat injects review context into (default)/messages and strips it on display', async () => {
  const ctx = makeTestCtx();
  await ctx.db.write('org_settings/default', { agentName: 'Knowledge Curator' });
  await ctx.defaultDb.write('agent/instance', { agent_name: 'Atlas' });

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

  await ctx.defaultDb.write('messages/agent_ack', {
    sender: 'agent',
    text: 'On it—pulling up details now.',
    thread_id: sent.thread_id,
    timestamp: '2026-12-10T12:00:10.000Z',
    processed: true,
  });
  await ctx.defaultDb.write('work/w_active_1', {
    id: 'w_active_1',
    type: 'M',
    status: 'active',
    title: 'Classify Contracts',
    source_meta: { address: { channel: 'dashboard', thread: sent.thread_id } },
    created_at: '2026-12-10T12:00:05.000Z',
  });

  const presence = await readCopilotPresence(ctx, human, { threadId: sent.thread_id });
  assert.equal(presence.missions.length, 1);
  assert.equal(presence.missions[0].id, 'w_active_1');

  const rawMessages = await ctx.defaultDb.listCollection('messages');
  assert.equal(rawMessages.length, 2);
  assert.match(rawMessages[0].text, /<knowledge_desk_context>/);
  assert.equal(stripContextEnvelope(rawMessages[0].text), 'Please reclassify this under privacy.');

  const listed = await listCopilotMessages(ctx, human, { context: { reviewId: review.id } });
  assert.equal(listed.messages.length, 2);
  assert.equal(listed.messages[0].text, 'Please reclassify this under privacy.');
  assert.equal(listed.messages[1].sender_name, 'Atlas');
  assert.equal(listed.messages[1].text, 'On it—pulling up details now.');
});
