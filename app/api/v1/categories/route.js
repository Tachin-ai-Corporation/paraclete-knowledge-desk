import { apiHandler } from '@/lib/kb/route.mjs';
import {
  CATEGORICAL_SOURCE_PRESETS,
  KNOWLEDGE_CATEGORIES,
  KNOWLEDGE_TAXONOMY,
  computeKnowledgeFacets,
  listCompanyPrecedents,
  listCompanySources,
} from '@/lib/desk-core/company-knowledge.mjs';

export const dynamic = 'force-dynamic';

export const GET = apiHandler(async ({ ctx }) => {
  const [sources, precedents] = await Promise.all([
    listCompanySources(ctx),
    listCompanyPrecedents(ctx),
  ]);
  const facets = computeKnowledgeFacets(sources, precedents);
  const existingTitles = new Set(sources.map((s) => s.title.toLowerCase()));

  const categories = KNOWLEDGE_CATEGORIES.map((id) => {
    const tax = KNOWLEDGE_TAXONOMY[id];
    const counts = facets.byCategory[id] || { coreSources: 0, pulseUpdates: 0, precedents: 0, stale: 0, total: 0 };
    const suggestedSources = (tax.suggestedSources || []).map((preset) => ({
      ...preset,
      category: id,
      connected: existingTitles.has(preset.title.toLowerCase()),
    }));
    return {
      ...tax,
      counts,
      suggestedSources,
    };
  });

  return {
    categories,
    presets: CATEGORICAL_SOURCE_PRESETS,
    facets,
  };
}, { roles: ['admin', 'curator', 'agent', 'submitter'] });
