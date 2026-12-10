import { apiHandler } from '@/lib/kb/route.mjs';
import { listCopilotMessages, sendCopilotMessage } from '@/lib/desk-core/paraclete-chat.mjs';

export const dynamic = 'force-dynamic';

export const GET = apiHandler(async ({ req, ctx, actor }) => {
  const url = new URL(req.url);
  return listCopilotMessages(ctx, actor, {
    threadId: url.searchParams.get('threadId') || '',
    context: {
      reviewId: url.searchParams.get('reviewId') || '',
      submissionId: url.searchParams.get('submissionId') || '',
      conflictId: url.searchParams.get('conflictId') || '',
    },
    before: url.searchParams.get('before') || '',
    since: url.searchParams.get('since') || '',
    limit: url.searchParams.get('limit') || undefined,
  });
}, { roles: ['admin', 'curator'] });

export const POST = apiHandler(async ({ req, ctx, actor }) => {
  const body = await req.json();
  return sendCopilotMessage(ctx, actor, {
    text: body?.text,
    threadId: body?.threadId || '',
    context: body?.context || null,
  });
}, { roles: ['admin', 'curator'] });
