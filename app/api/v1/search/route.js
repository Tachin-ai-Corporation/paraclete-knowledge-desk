import { apiHandler } from '@/lib/kb/route.mjs';
import { searchCompanyKnowledge } from '@/lib/desk-core/company-knowledge.mjs';

export const dynamic = 'force-dynamic';

export const GET = apiHandler(async ({ req, ctx }) => {
  const url = new URL(req.url);
  const query = url.searchParams.get('q') || url.searchParams.get('query') || '';
  const category = url.searchParams.get('category') || '';
  const layer = url.searchParams.get('layer') || 'all';
  const kind = url.searchParams.get('kind') || 'all';
  const freshOnly = url.searchParams.get('freshOnly') === '1' || url.searchParams.get('freshOnly') === 'true';
  const sinceDays = Number(url.searchParams.get('days') || url.searchParams.get('sinceDays') || 0);
  const limit = Number(url.searchParams.get('limit') || 15);
  const includeFacets = url.searchParams.get('facets') === '1' || url.searchParams.get('includeFacets') === '1';

  const result = await searchCompanyKnowledge(ctx, {
    query,
    category,
    layer,
    kind,
    freshOnly,
    sinceDays,
    limit,
    includeFacets,
  });

  const hits = Array.isArray(result) ? result : result.hits;
  const facets = Array.isArray(result) ? undefined : result.facets;
  return {
    query,
    category,
    layer,
    kind,
    count: hits.length,
    hits,
    ...(facets ? { facets } : {}),
  };
}, { roles: ['admin', 'curator', 'agent', 'submitter'] });
