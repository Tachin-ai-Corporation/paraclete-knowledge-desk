import { apiHandler } from '@/lib/kb/route.mjs';
import { getSubmission, updateSubmission } from '@/lib/kb/submissions.mjs';

export const dynamic = 'force-dynamic';

export const GET = apiHandler(async ({ ctx, params }) => {
  const res = await getSubmission(ctx, params.id);
  if (!res) throw Object.assign(new Error('Submission not found'), { status: 404 });
  return res;
}, { roles: ['admin', 'curator', 'agent', 'submitter'] });

export const PATCH = apiHandler(async ({ req, ctx, actor, params }) => {
  const body = await req.json();
  const res = await updateSubmission(ctx, params.id, body || {}, actor);
  if (!res) throw Object.assign(new Error('Submission not found'), { status: 404 });
  return res;
}, { roles: ['admin', 'curator', 'agent'] });
