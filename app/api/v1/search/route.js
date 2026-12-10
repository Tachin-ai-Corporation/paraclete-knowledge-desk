import { apiHandler } from '@/lib/kb/route.mjs';
import { searchCompanyKnowledge } from '@/lib/desk-core/company-knowledge.mjs';

export const dynamic = 'force-dynamic';

export const GET = apiHandler(async ({ req, ctx }) => {
  const url = new URL(req.url);
  const query = url.searchParams.get('q') || url.searchParams.get('query') || '';
  const category = url.searchParams.get('category') || '';
  const kind = url.searchParams.get('kind') || 'all';
  const limit = Number(url.searchParams.get('limit') || 10);
  const hits = await searchCompanyKnowledge(ctx, { query, category, kind, limit });
  return { query, category, kind, count: hits.length, hits };
}, { roles: ['admin', 'curator', 'agent', 'submitter'] });
