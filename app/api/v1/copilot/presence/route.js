import { apiHandler } from '@/lib/kb/route.mjs';
import { readCopilotPresence } from '@/lib/desk-core/paraclete-chat.mjs';

export const dynamic = 'force-dynamic';

export const GET = apiHandler(async ({ req, ctx, actor }) => {
  const url = new URL(req.url);
  return readCopilotPresence(ctx, actor, {
    threadId: url.searchParams.get('threadId') || '',
    context: {
      reviewId: url.searchParams.get('reviewId') || '',
      submissionId: url.searchParams.get('submissionId') || '',
      conflictId: url.searchParams.get('conflictId') || '',
    },
  });
}, { roles: ['admin', 'curator'] });
