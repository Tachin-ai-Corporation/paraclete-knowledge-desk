// lib/desk-core/company-knowledge.mjs: Canonical Company Knowledge & Precedent store on
// host `(default)/company_sources` and `(default)/company_precedents`, supporting dual-layer
// knowledge (`core` Strong Internal Core vs `pulse` Live Company Pulse), categorical taxonomy,
// deterministic abstraction (`abstract`, `keyFacts`, `keywords`), and faceted hybrid search.

import { createHash, randomUUID } from 'node:crypto';

export const KNOWLEDGE_LAYERS = Object.freeze(['core', 'pulse']);

export const KNOWLEDGE_CATEGORIES = Object.freeze([
  'strategy',
  'product',
  'security',
  'privacy',
  'legal',
  'customer',
  'finance',
  'operations',
  'general',
]);

export const KNOWLEDGE_TAXONOMY = Object.freeze({
  strategy: Object.freeze({
    id: 'strategy',
    label: 'Company & Strategy',
    shortLabel: 'Strategy',
    description: 'Mission, OKRs, board priorities, executive updates, and organizational announcements.',
    coreFreshnessDays: 90,
    pulseFreshnessDays: 21,
    suggestedSources: [
      { id: 'preset_strategy_handbook', title: 'Company Mission & Strategic Priorities', kind: 'manual_doc', knowledgeLayer: 'core', freshnessDays: 90, ownerRole: 'Executive Lead', tags: ['strategy', 'okr', 'roadmap'] },
      { id: 'preset_strategy_updates', title: 'Weekly Leadership & All-Hands Digest', kind: 'drive_folder', knowledgeLayer: 'pulse', freshnessDays: 14, ownerRole: 'Chief of Staff', tags: ['all-hands', 'announcements'] },
    ],
  }),
  product: Object.freeze({
    id: 'product',
    label: 'Product & Engineering',
    shortLabel: 'Product & Eng',
    description: 'Architecture specs, API contracts, release notes, reliability benchmarks, and RFCs.',
    coreFreshnessDays: 90,
    pulseFreshnessDays: 21,
    suggestedSources: [
      { id: 'preset_product_arch', title: 'Platform Architecture & System Overview', kind: 'drive_doc', knowledgeLayer: 'core', freshnessDays: 90, ownerRole: 'Engineering Lead', tags: ['architecture', 'api', 'platform'] },
      { id: 'preset_product_releases', title: 'Product Changelog & Launch Notes', kind: 'drive_folder', knowledgeLayer: 'pulse', freshnessDays: 14, ownerRole: 'Product Management', tags: ['release', 'changelog'] },
    ],
  }),
  security: Object.freeze({
    id: 'security',
    label: 'Security & Trust',
    shortLabel: 'Security',
    description: 'Encryption standards, SOC 2/ISO controls, incident SLAs, subprocessors, and questionnaire answers.',
    coreFreshnessDays: 60,
    pulseFreshnessDays: 14,
    suggestedSources: [
      { id: 'preset_security_posture', title: 'Information Security & Encryption Standard', kind: 'drive_doc', knowledgeLayer: 'core', freshnessDays: 60, ownerRole: 'Security Lead', tags: ['soc2', 'kms', 'incident-sla'] },
      { id: 'preset_security_qa', title: 'Security Questionnaire Standard Answers (Q&A Sheet)', kind: 'drive_sheet', knowledgeLayer: 'core', freshnessDays: 60, ownerRole: 'Security & Trust', tags: ['questionnaire', 'infosec'], importQa: true },
    ],
  }),
  privacy: Object.freeze({
    id: 'privacy',
    label: 'Privacy & Data Governance',
    shortLabel: 'Privacy',
    description: 'Data retention schedules, GDPR/CCPA notices, DSAR procedures, and subprocessor registry.',
    coreFreshnessDays: 90,
    pulseFreshnessDays: 30,
    suggestedSources: [
      { id: 'preset_privacy_subprocessors', title: 'Approved Subprocessors & Data Flows', kind: 'drive_doc', knowledgeLayer: 'core', freshnessDays: 60, ownerRole: 'Privacy Officer', tags: ['gdpr', 'dpa', 'subprocessor'] },
    ],
  }),
  legal: Object.freeze({
    id: 'legal',
    label: 'Legal & Commercial',
    shortLabel: 'Legal',
    description: 'MSA/NDA negotiation playbooks, fallback clauses, IP/liability positions, and compliance rules.',
    coreFreshnessDays: 90,
    pulseFreshnessDays: 30,
    suggestedSources: [
      { id: 'preset_legal_playbook', title: 'Commercial & NDA Negotiation Playbook', kind: 'drive_doc', knowledgeLayer: 'core', freshnessDays: 90, ownerRole: 'General Counsel', tags: ['msa', 'nda', 'playbook'] },
    ],
  }),
  customer: Object.freeze({
    id: 'customer',
    label: 'Customer & Support',
    shortLabel: 'Customer',
    description: 'Support macros, known issues, escalation paths, onboarding guides, and account signals.',
    coreFreshnessDays: 60,
    pulseFreshnessDays: 14,
    suggestedSources: [
      { id: 'preset_customer_faq', title: 'Customer Support Canonical Playbook & SLAs', kind: 'drive_doc', knowledgeLayer: 'core', freshnessDays: 60, ownerRole: 'Support Lead', tags: ['support', 'sla', 'faq'] },
      { id: 'preset_customer_pulse', title: 'Customer & Support Trend Digests', kind: 'drive_folder', knowledgeLayer: 'pulse', freshnessDays: 14, ownerRole: 'Support Agent', tags: ['support-inbox', 'escalations'] },
    ],
  }),
  finance: Object.freeze({
    id: 'finance',
    label: 'Finance & Procurement',
    shortLabel: 'Finance',
    description: 'Pricing tiers, billing policies, procurement approvals, tax/W-9 compliance, and vendor budgets.',
    coreFreshnessDays: 90,
    pulseFreshnessDays: 30,
    suggestedSources: [
      { id: 'preset_finance_procurement', title: 'Commercial Pricing & Procurement Policy', kind: 'drive_doc', knowledgeLayer: 'core', freshnessDays: 90, ownerRole: 'Finance Lead', tags: ['pricing', 'billing', 'procurement'] },
    ],
  }),
  operations: Object.freeze({
    id: 'operations',
    label: 'Operations & People',
    shortLabel: 'Operations',
    description: 'Runbooks, vendor management, IT access policies, onboarding SOPs, and incident updates.',
    coreFreshnessDays: 90,
    pulseFreshnessDays: 21,
    suggestedSources: [
      { id: 'preset_ops_runbooks', title: 'Internal Operations & IT Runbooks', kind: 'drive_folder', knowledgeLayer: 'core', freshnessDays: 90, ownerRole: 'Operations Lead', tags: ['runbook', 'sop', 'onboarding'] },
    ],
  }),
  general: Object.freeze({
    id: 'general',
    label: 'General Reference',
    shortLabel: 'General',
    description: 'Cross-functional guides, company glossary, and miscellaneous working references.',
    coreFreshnessDays: 90,
    pulseFreshnessDays: 30,
    suggestedSources: [],
  }),
});

export const CATEGORICAL_SOURCE_PRESETS = Object.freeze(
  KNOWLEDGE_CATEGORIES.flatMap((cat) =>
    (KNOWLEDGE_TAXONOMY[cat]?.suggestedSources || []).map((s) => Object.freeze({ ...s, category: cat })),
  ),
);

export const SOURCE_KINDS = Object.freeze([
  'drive_folder',
  'drive_doc',
  'drive_sheet',
  'drive_slides',
  'drive_file',
  'email_thread',
  'uploaded_file',
  'agent_signal',
  'vanta_policy',
  'vanta_catalog',
  'vanta_pulse',
  'manual_doc',
  'url_ref',
]);

export const CONCEPT_KINDS = Object.freeze([
  'product',
  'company',
  'acronym',
  'term',
  'deprecated_name',
]);

export const CONCEPT_MODES = Object.freeze(['auto_normalize', 'flag_only']);

export const CONCEPT_PROTECT_SCOPES = Object.freeze([
  'urls',
  'emails',
  'code_blocks',
  'executed_contracts',
  'legal_templates',
]);

export const DEFAULT_CONCEPT_PROTECT = Object.freeze([...CONCEPT_PROTECT_SCOPES]);

export const DEFAULT_FRESHNESS_DAYS = 90;
export const DEFAULT_PULSE_FRESHNESS_DAYS = 30;
const DAY_MS = 86_400_000;
const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'your', 'are', 'was', 'were', 'have',
  'has', 'had', 'not', 'but', 'can', 'will', 'all', 'any', 'our', 'about', 'what', 'when',
  'where', 'how', 'please', 'does', 'into', 'they', 'their', 'which', 'also', 'than', 'only',
  'been', 'being', 'more', 'most', 'such', 'other', 'each', 'very', 'some', 'just', 'then',
  'must', 'should', 'could', 'would', 'here', 'there', 'subject', 'date', 'email',
]);

export function sha256(text) {
  return createHash('sha256').update(String(text || ''), 'utf8').digest('hex');
}

export function normalizeLayer(layer, fallback = 'core') {
  const raw = String(layer || '').trim().toLowerCase();
  if (raw === 'pulse' || raw === 'live' || raw === 'current' || raw === 'updates' || raw === 'stream') return 'pulse';
  if (raw === 'core' || raw === 'canon' || raw === 'internal' || raw === 'reference' || raw === 'static') return 'core';
  return fallback === 'pulse' ? 'pulse' : 'core';
}

export function inferKnowledgeLayer(input = {}) {
  if (input.knowledgeLayer) return normalizeLayer(input.knowledgeLayer, 'core');
  const origin = String(input.originApp || input.originType || '').trim().toLowerCase();
  const hay = `${input.title || ''} ${input.kind || ''} ${input.subject || ''} ${input.summary || ''}`.toLowerCase();
  if (/policy|standard|playbook|architecture|specification|sop|runbook|handbook|questionnaire|subprocessor/.test(hay)) {
    return 'core';
  }
  if (origin === 'agent_feeder' || origin === 'chat_intake') return 'pulse';
  if (/weekly|digest|update|announcement|release\s+notes?|changelog|incident|outage|briefing|status\s+report|ticket|triage|what'?s\s+going\s+on|alert/.test(hay)) {
    return 'pulse';
  }
  return 'core';
}

export function normalizeCategory(category, fallback = 'general') {
  const raw = String(category || '').trim().toLowerCase();
  if (!raw) return fallback;
  if (KNOWLEDGE_CATEGORIES.includes(raw)) return raw;
  if (/strat|okr|board|vision|mission|exec|all[- ]hands|company/.test(raw)) return 'strategy';
  if (/prod|arch|spec|roadmap|feature|api|platform|eng|release|deploy/.test(raw)) return 'product';
  if (/sec|soc|iso|kms|encrypt|compliance|trust|infosec|vulnerab/.test(raw)) return 'security';
  if (/priv|gdpr|ccpa|dsar|dpa|pii|subprocessor|retention/.test(raw)) return 'privacy';
  if (/legal|contract|msa|nda|playbook|policy|corp|counsel|governance/.test(raw)) return 'legal';
  if (/cust|support|ticket|csat|account|onboard|helpdesk|escalation/.test(raw)) return 'customer';
  if (/fin|bill|invoic|tax|procure|budget|accounting|pricing/.test(raw)) return 'finance';
  if (/ops|oper|runbook|incident|devops|hr|people|it\b|vendor/.test(raw)) return 'operations';
  return fallback;
}

const AGENT_DISCLAIMER_PATTERNS = [
  /(?:^|\n)\s*A review aid,\s*not legal advice\.\s*Items marked\s*[\u201c"']?for counsel[\u201d"']?\s*need a lawyer(?:'|\u2019)?s decision\.\s*/gi,
];

export function stripAgentDisclaimers(text) {
  let out = String(text || '');
  for (const re of AGENT_DISCLAIMER_PATTERNS) {
    out = out.replace(re, '\n');
  }
  return out.replace(/^\n+/, '').trim();
}

export function stripBoilerplateForAbstract(text) {
  const lines = stripAgentDisclaimers(text).replace(/\r\n/g, '\n').split('\n');
  const cleaned = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      if (cleaned.length && cleaned[cleaned.length - 1] !== '') cleaned.push('');
      continue;
    }
    if (/^(?:---+\s*Original Message\s*---+|On .+ wrote:|Sent from my )/i.test(trimmed)) break;
    if (/^(?:Return-Path|Delivered-To|MIME-Version|Content-Type|Message-ID|DKIM-Signature):/i.test(trimmed)) continue;
    cleaned.push(line);
  }
  return cleaned.join('\n').trim();
}

/**
 * Deterministically abstracts a document into clean executive summary (`abstract`),
 * atomic `keyFacts` (bullets/rules/metrics), top `keywords`, `headings`, and searchable `chunks`.
 * Zero LLM calls.
 */
export function abstractDocument(text, { title = '', category = 'general', knowledgeLayer = 'core', maxFacts = 10 } = {}) {
  const body = stripBoilerplateForAbstract(text);
  const chunked = chunkDocumentText(body);
  const lines = body.split('\n').map((l) => l.trim()).filter(Boolean);

  // Build concise abstract from the highest-information non-heading lines
  const proseLines = lines.filter((l) => !/^#{1,6}\s+/.test(l) && !/^<!--/.test(l) && l.length >= 20);
  const rawAbstract = proseLines.slice(0, 4).join(' ').replace(/\s+/g, ' ').trim() || body.slice(0, 420);
  const abstract = rawAbstract.length > 420 ? `${rawAbstract.slice(0, 417)}...` : rawAbstract;

  // Extract atomic key facts: bullets, numbered rules, or lines carrying concrete metrics/SLAs/policies
  const facts = [];
  const seenFact = new Set();
  for (const l of lines) {
    if (facts.length >= maxFacts) break;
    const isBullet = /^(?:[-*•]|\d+[.)])\s+/.test(l);
    const hasSignal = /\b(?:must|shall|never|always|required|within|every|days?|hours?|minutes?|sla|rotat|encrypt|approved|effective|deadline|\d+%|\$\d+)\b/i.test(l);
    if (!isBullet && !hasSignal) continue;
    if (/^#{1,6}\s+/.test(l) || /^\|[-\s|:]+\|$/.test(l)) continue;
    const fact = l.replace(/^(?:[-*•]|\d+[.)])\s+/, '').replace(/\s+/g, ' ').trim();
    if (fact.length < 18 || fact.length > 280) continue;
    const key = fact.toLowerCase().slice(0, 64);
    if (seenFact.has(key)) continue;
    seenFact.add(key);
    facts.push(fact);
  }
  if (facts.length === 0 && proseLines.length > 0) {
    for (const p of proseLines.slice(0, 3)) {
      const clipped = p.length > 260 ? `${p.slice(0, 257)}...` : p;
      facts.push(clipped);
    }
  }

  // Extract top frequency domain keywords
  const freq = new Map();
  const tokenSrc = `${title} ${category} ${knowledgeLayer} ${body.slice(0, 20_000)}`.toLowerCase();
  for (const tok of tokenSrc.split(/[^a-z0-9_-]+/)) {
    if (tok.length < 3 || STOP_WORDS.has(tok) || /^\d+$/.test(tok)) continue;
    freq.set(tok, (freq.get(tok) || 0) + 1);
  }
  const keywords = [...freq.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 12)
    .map(([k]) => k);

  return {
    ...chunked,
    abstract,
    keyFacts: facts,
    keywords,
  };
}

export function chunkDocumentText(text, { maxChunks = 64, maxChunkChars = 3200 } = {}) {
  const normalized = String(text || '').replace(/\r\n/g, '\n').trim();
  if (!normalized) return { sha256: sha256(''), charCount: 0, headings: [], summary: '', chunks: [] };

  const lines = normalized.split('\n');
  const sections = [];
  let currentHeading = 'Overview';
  let buffer = [];

  const flush = () => {
    const body = buffer.join('\n').trim();
    if (!body) return;
    if (body.length <= maxChunkChars) {
      sections.push({ section: currentHeading, heading: currentHeading, text: body });
    } else {
      for (let i = 0; i < body.length && sections.length < maxChunks; i += maxChunkChars) {
        const slice = body.slice(i, i + maxChunkChars).trim();
        sections.push({ section: currentHeading, heading: currentHeading, text: slice });
      }
    }
    buffer = [];
  };

  for (const line of lines) {
    const headingMatch = /^(?:#{1,4}\s+|(?:\d+(?:\.\d+)?)\.\s+[A-Z])(.+)$/.exec(line.trim());
    if (headingMatch && buffer.join('\n').trim().length >= 80) {
      flush();
      currentHeading = line.trim().replace(/^#+\s*/, '').slice(0, 120);
    } else if (headingMatch && buffer.length === 0) {
      currentHeading = line.trim().replace(/^#+\s*/, '').slice(0, 120);
    }
    buffer.push(line);
    if (sections.length >= maxChunks) break;
  }
  if (sections.length < maxChunks) flush();

  const chunks = sections.slice(0, maxChunks).map((s, index) => ({
    index,
    section: s.section,
    heading: s.heading,
    text: s.text,
  }));
  return {
    sha256: sha256(normalized),
    charCount: normalized.length,
    headings: [...new Set(chunks.map((c) => c.section).filter(Boolean))],
    summary: normalized.slice(0, 500),
    chunks,
  };
}

export function parseCsvRows(csvText) {
  const input = String(csvText || '').replace(/^\uFEFF/, '');
  if (!input.trim()) return [];
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }
    if (ch === '"') inQuotes = true;
    else if (ch === ',') { row.push(cell.trim()); cell = ''; }
    else if (ch === '\r') continue;
    else if (ch === '\n') {
      row.push(cell.trim());
      if (row.some((v) => v !== '')) rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  row.push(cell.trim());
  if (row.some((v) => v !== '')) rows.push(row);
  return rows;
}

export function parseQaRows(rows, { defaultCategory = 'security', sourceDocId = '', sourceTitle = '', sourceRef = '' } = {}) {
  if (!Array.isArray(rows) || rows.length === 0) return [];
  let records = rows;
  if (Array.isArray(rows[0])) {
    const headers = rows[0].map((h) => String(h || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_'));
    records = rows.slice(1).map((r) => {
      const obj = {};
      headers.forEach((h, idx) => { if (h) obj[h] = r[idx] ?? ''; });
      return obj;
    });
  }
  const pick = (obj, keys) => {
    for (const k of keys) {
      for (const [ok, ov] of Object.entries(obj || {})) {
        const clean = ok.toLowerCase().replace(/[^a-z0-9]+/g, '_');
        if (clean === k || clean.includes(k)) {
          const val = String(ov || '').trim();
          if (val) return val;
        }
      }
    }
    return '';
  };

  const out = [];
  for (const row of records) {
    const question = pick(row, ['question', 'prompt', 'control', 'inquiry']);
    const approvedAnswer = pick(row, ['approved_answer', 'answer', 'response', 'standard_answer', 'position']);
    if (!question || !approvedAnswer) continue;
    const rawCat = pick(row, ['category', 'domain', 'stream']);
    const topic = pick(row, ['topic', 'area', 'section', 'clause']);
    const fallbackPosition = pick(row, ['fallback', 'fallback_position', 'notes']);
    const approvedBy = pick(row, ['approved_by', 'owner', 'approver']);
    const tagsRaw = pick(row, ['tags', 'keywords']);
    out.push({
      question,
      approvedAnswer,
      category: normalizeCategory(rawCat || topic, defaultCategory),
      topic,
      fallbackPosition,
      approvedBy,
      tags: tagsRaw ? tagsRaw.split(/[,;]+/).map((t) => t.trim()).filter(Boolean) : [],
      sourceDocIds: sourceDocId ? [sourceDocId] : [],
      sourceRef: sourceRef || sourceTitle || sourceDocId || '',
    });
  }
  return out;
}

export function sanitizePrecedentText(text, { redactTerms = [] } = {}) {
  let out = String(text || '').replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[redacted-email]');
  out = out.replace(/\b\d{3}-\d{2}-\d{4}\b/g, '[redacted-ssn]');
  out = out.replace(/\b\d{2}-\d{7}\b/g, '[redacted-ein]');
  for (const term of redactTerms || []) {
    const t = String(term || '').trim();
    if (t.length < 3) continue;
    const escaped = t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(escaped, 'gi'), '[counterparty]');
  }
  return out.trim();
}

export function detectUnredactedPii(text) {
  const s = String(text || '');
  const emails = s.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) || [];
  const ssns = s.match(/\b\d{3}-\d{2}-\d{4}\b/g) || [];
  return {
    hasPii: emails.length > 0 || ssns.length > 0,
    emails,
    ssns,
  };
}

function escapeConceptRegex(str) {
  return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function parseConceptAliases(rawAliases, canonical = '') {
  const list = Array.isArray(rawAliases)
    ? rawAliases
    : String(rawAliases || '').split(/[\n,;]+/);
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const clean = String(item || '').trim();
    if (!clean || clean === canonical || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out.slice(0, 60);
}

function normalizeConceptProtect(rawProtect) {
  if (!Array.isArray(rawProtect)) return [...DEFAULT_CONCEPT_PROTECT];
  const valid = new Set(CONCEPT_PROTECT_SCOPES);
  return [...new Set(rawProtect.map((s) => String(s || '').trim()).filter((s) => valid.has(s)))];
}

export function normalizeConceptInput(input = {}) {
  const canonical = String(input.canonical || '').trim().slice(0, 120);
  if (!canonical) {
    throw Object.assign(new Error('canonical term is required'), { status: 400 });
  }
  const kindRaw = String(input.kind || 'term').trim().toLowerCase();
  const kind = CONCEPT_KINDS.includes(kindRaw) ? kindRaw : 'term';
  const modeRaw = String(input.mode || 'auto_normalize').trim().toLowerCase();
  const mode = CONCEPT_MODES.includes(modeRaw) ? modeRaw : 'auto_normalize';
  const aliases = parseConceptAliases(input.aliases, canonical);
  const caseSensitive = input.caseSensitive === true;
  const definition = String(input.definition || '').trim().slice(0, 1000);
  const category = normalizeCategory(input.category || 'general');
  const protect = normalizeConceptProtect(input.protect);
  const notes = String(input.notes || '').trim().slice(0, 1000);
  return {
    canonical,
    aliases,
    kind,
    mode,
    caseSensitive,
    definition,
    category,
    protect,
    notes,
  };
}

export function isProtectedDocument(docMeta = {}, protectScopes = DEFAULT_CONCEPT_PROTECT) {
  const scopes = new Set(normalizeConceptProtect(protectScopes));
  if (!scopes.has('executed_contracts') && !scopes.has('legal_templates')) return false;
  const cat = normalizeCategory(docMeta.category || '', 'general');
  const sub = String(docMeta.subcategory || '').toLowerCase();
  const title = String(docMeta.title || '');
  const tags = Array.isArray(docMeta.tags) ? docMeta.tags.map((t) => String(t || '').toLowerCase()) : [];
  const hay = `${title} ${sub} ${tags.join(' ')}`;

  if (scopes.has('executed_contracts')) {
    if (tags.includes('executed_contract') || tags.includes('signed_contract')) return true;
    if ((cat === 'legal' || sub.includes('contract') || tags.includes('contract'))
      && /\b(executed|signed|countersigned|fully[- ]executed|client\s+contract|customer\s+agreement|msa|sow|baa|dpa|order\s+form)\b/i.test(hay)) {
      return true;
    }
  }
  if (scopes.has('legal_templates')) {
    if (tags.includes('legal_template') || tags.includes('contract_template')) return true;
    if ((cat === 'legal' || sub.includes('template'))
      && /\b(template|standard\s+form|playbook\s+clause|boilerplate)\b/i.test(hay)) {
      return true;
    }
  }
  return false;
}

/**
 * Deterministically normalizes curated text according to active canonical concepts while keeping
 * raw source provenance separate and sparing protected spans (URLs, emails, code blocks) and
 * protected document classes (executed legal contracts, legal templates). Zero LLM calls.
 */
export function normalizeTextWithConcepts(text, concepts = [], docMeta = {}) {
  const raw = String(text || '');
  if (!raw || !Array.isArray(concepts) || concepts.length === 0) {
    return { text: raw, replacements: [], flags: [], totalReplacements: 0, totalFlags: 0, protectedDoc: false };
  }
  const active = concepts
    .filter((c) => c && c.status !== 'retired' && String(c.canonical || '').trim())
    .sort((a, b) => String(b.canonical).length - String(a.canonical).length || String(a.canonical).localeCompare(String(b.canonical)));
  if (active.length === 0) {
    return { text: raw, replacements: [], flags: [], totalReplacements: 0, totalFlags: 0, protectedDoc: false };
  }

  let out = raw;
  const repMap = new Map();
  const flagMap = new Map();
  let protectedDocHit = false;

  for (const concept of active) {
    const canonical = String(concept.canonical).trim();
    const caseSensitive = concept.caseSensitive === true;
    const aliases = parseConceptAliases(concept.aliases, canonical);
    const terms = [...new Set(caseSensitive ? aliases : [...aliases, canonical])]
      .filter(Boolean)
      .sort((a, b) => b.length - a.length || a.localeCompare(b));
    if (terms.length === 0) continue;

    const protect = normalizeConceptProtect(concept.protect);
    const docProtected = isProtectedDocument(docMeta, protect);
    if (docProtected) protectedDocHit = true;

    let markerPrefix = '__KD_CONCEPT_MASK_';
    while (out.includes(markerPrefix)) markerPrefix += 'X';
    const masked = [];
    const maskMatch = (m) => {
      const token = `${markerPrefix}${masked.length}__`;
      masked.push(m);
      return token;
    };

    let working = out;
    if (protect.includes('code_blocks')) {
      working = working.replace(/```[\s\S]*?```/g, maskMatch);
      working = working.replace(/`[^`\n]+`/g, maskMatch);
    }
    if (protect.includes('urls')) {
      working = working.replace(/https?:\/\/[^\s)\]>,"']+/gi, maskMatch);
    }
    if (protect.includes('emails')) {
      working = working.replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, maskMatch);
    }

    const pattern = new RegExp(
      `(?<![A-Za-z0-9_])(?:${terms.map(escapeConceptRegex).join('|')})(?![A-Za-z0-9_])`,
      caseSensitive ? 'g' : 'gi',
    );

    const isFlagOnly = concept.mode === 'flag_only' || docProtected;
    const reason = docProtected ? 'protected_document' : 'flag_only';

    working = working.replace(pattern, (matched) => {
      if (matched === canonical) return matched;
      if (isFlagOnly) {
        const key = `${concept.id || canonical}|${matched}|${reason}`;
        const prev = flagMap.get(key) || { conceptId: concept.id || '', canonical, from: matched, count: 0, reason };
        prev.count += 1;
        flagMap.set(key, prev);
        return matched;
      }
      const key = `${concept.id || canonical}|${matched}|${canonical}`;
      const prev = repMap.get(key) || { conceptId: concept.id || '', canonical, from: matched, to: canonical, count: 0 };
      prev.count += 1;
      repMap.set(key, prev);
      return canonical;
    });

    if (masked.length > 0) {
      const unmaskRe = new RegExp(`${escapeConceptRegex(markerPrefix)}(\\d+)__`, 'g');
      working = working.replace(unmaskRe, (_, idx) => masked[Number(idx)] ?? _);
    }
    out = working;
  }

  const replacements = [...repMap.values()];
  const flags = [...flagMap.values()];
  return {
    text: out,
    replacements,
    flags,
    totalReplacements: replacements.reduce((s, r) => s + r.count, 0),
    totalFlags: flags.reduce((s, f) => s + f.count, 0),
    protectedDoc: protectedDocHit,
  };
}

export function normalizeObjectFieldsWithConcepts(obj = {}, fields = [], concepts = [], docMeta = {}) {
  const values = { ...obj };
  const repMap = new Map();
  const flagMap = new Map();
  let protectedDoc = false;

  const accumulate = (res) => {
    if (res.protectedDoc) protectedDoc = true;
    for (const r of res.replacements || []) {
      const k = `${r.conceptId}|${r.from}|${r.to}`;
      const prev = repMap.get(k) || { ...r, count: 0 };
      prev.count += r.count;
      repMap.set(k, prev);
    }
    for (const f of res.flags || []) {
      const k = `${f.conceptId}|${f.from}|${f.reason}`;
      const prev = flagMap.get(k) || { ...f, count: 0 };
      prev.count += f.count;
      flagMap.set(k, prev);
    }
  };

  for (const field of fields) {
    const val = values[field];
    if (typeof val === 'string' && val.length > 0) {
      const res = normalizeTextWithConcepts(val, concepts, docMeta);
      values[field] = res.text;
      accumulate(res);
    } else if (Array.isArray(val) && val.length > 0) {
      values[field] = val.map((item) => {
        if (typeof item !== 'string' || !item) return item;
        const res = normalizeTextWithConcepts(item, concepts, docMeta);
        accumulate(res);
        return res.text;
      });
    }
  }

  const replacements = [...repMap.values()];
  const flags = [...flagMap.values()];
  const totalReplacements = replacements.reduce((s, r) => s + r.count, 0);
  const totalFlags = flags.reduce((s, f) => s + f.count, 0);
  const normalizationsApplied = (totalReplacements > 0 || totalFlags > 0)
    ? { totalReplacements, totalFlags, replacements, flags, protectedDoc, appliedAt: new Date().toISOString() }
    : null;

  return { values, normalizationsApplied };
}

export function mergeNormalizationsApplied(prior, current) {
  const p = prior && typeof prior === 'object' ? prior : null;
  const c = current && typeof current === 'object' ? current : null;
  if (!p && !c) return null;
  if (!c || ((c.totalReplacements || 0) === 0 && (c.totalFlags || 0) === 0)) return p;
  if (!p || ((p.totalReplacements || 0) === 0 && (p.totalFlags || 0) === 0)) return c;
  const repMap = new Map();
  for (const r of [...(p.replacements || []), ...(c.replacements || [])]) {
    const k = `${r.conceptId || ''}|${r.from}|${r.to}`;
    const prev = repMap.get(k) || { ...r, count: 0 };
    prev.count += r.count || 0;
    repMap.set(k, prev);
  }
  const flagMap = new Map();
  for (const f of [...(p.flags || []), ...(c.flags || [])]) {
    const k = `${f.conceptId || ''}|${f.from}|${f.reason || ''}`;
    const prev = flagMap.get(k) || { ...f, count: 0 };
    prev.count += f.count || 0;
    flagMap.set(k, prev);
  }
  const replacements = [...repMap.values()];
  const flags = [...flagMap.values()];
  return {
    totalReplacements: replacements.reduce((s, r) => s + r.count, 0),
    totalFlags: flags.reduce((s, f) => s + f.count, 0),
    replacements,
    flags,
    protectedDoc: Boolean(p.protectedDoc || c.protectedDoc),
    appliedAt: c.appliedAt || p.appliedAt || new Date().toISOString(),
  };
}

export function expandQueryWithConcepts(query, concepts = []) {
  const qStr = String(query || '').trim();
  if (!qStr || !Array.isArray(concepts) || concepts.length === 0) {
    return { expandedQuery: qStr, matchedConcepts: [] };
  }
  const additions = [];
  const matchedConcepts = [];
  for (const concept of concepts) {
    if (!concept || concept.status === 'retired' || !concept.canonical) continue;
    const canonical = String(concept.canonical).trim();
    const aliases = parseConceptAliases(concept.aliases, canonical);
    const terms = [canonical, ...aliases].filter(Boolean).sort((a, b) => b.length - a.length);
    if (terms.length === 0) continue;
    const re = new RegExp(`(?<![A-Za-z0-9_])(?:${terms.map(escapeConceptRegex).join('|')})(?![A-Za-z0-9_])`, 'i');
    const match = re.exec(qStr);
    if (!match) continue;
    matchedConcepts.push({ id: concept.id || '', canonical, matchedTerm: match[0] });
    additions.push(canonical);
    for (const alias of aliases.slice(0, 4)) additions.push(alias);
  }
  const expandedQuery = additions.length ? `${qStr} ${additions.join(' ')}` : qStr;
  return { expandedQuery, matchedConcepts };
}

export async function listCompanyConcepts(ctx, { kind = '', includeRetired = false, limit = 200 } = {}) {
  const db = ctx.defaultDb || ctx.db;
  const rows = await db.listCollection('company_concepts', { pageSize: Math.min(Math.max(Number(limit) || 200, 1), 500) }).catch(() => []);
  const normKind = kind ? String(kind).trim().toLowerCase() : '';
  return rows
    .filter((r) => includeRetired || r.status !== 'retired')
    .filter((r) => !normKind || r.kind === normKind)
    .sort((a, b) => String(a.canonical || '').localeCompare(String(b.canonical || '')));
}

export async function getCompanyConcept(ctx, id) {
  const db = ctx.defaultDb || ctx.db;
  const doc = await db.read(`company_concepts/${id}`).catch(() => null);
  return doc ? { ...doc, id: doc.id || id } : null;
}

export async function upsertCompanyConcept(ctx, input = {}, actor = {}) {
  const db = ctx.defaultDb || ctx.db;
  const normalized = normalizeConceptInput(input);
  const nowIso = new Date(ctx.now ? ctx.now() : Date.now()).toISOString();
  const id = String(input.id || `con_${sha256(normalized.canonical.toLowerCase()).slice(0, 12)}`).replace(/[^A-Za-z0-9_.-]/g, '_');
  const existing = await db.read(`company_concepts/${id}`).catch(() => null);
  const actorEmail = String(actor?.email || input.updatedBy || existing?.updatedBy || 'curator').trim();

  const record = {
    id,
    ...normalized,
    status: input.status === 'retired' ? 'retired' : 'active',
    isSimulation: Boolean(input.isSimulation ?? existing?.isSimulation),
    createdBy: existing?.createdBy || actorEmail,
    updatedBy: actorEmail,
    createdAt: existing?.createdAt || nowIso,
    updatedAt: nowIso,
  };
  await db.write(`company_concepts/${id}`, record);
  return record;
}

export async function retireCompanyConcept(ctx, id, { reason = '', actor = {} } = {}) {
  const db = ctx.defaultDb || ctx.db;
  const cur = await db.read(`company_concepts/${id}`).catch(() => null);
  if (!cur) return null;
  const nowIso = new Date(ctx.now ? ctx.now() : Date.now()).toISOString();
  const updated = {
    ...cur,
    status: 'retired',
    retiredReason: String(reason || '').trim(),
    retiredAt: nowIso,
    updatedBy: String(actor?.email || cur.updatedBy || 'curator').trim(),
    updatedAt: nowIso,
  };
  await db.write(`company_concepts/${id}`, updated);
  return updated;
}

export function evaluateSourceFreshness(source, nowMs = Date.now()) {
  const layer = normalizeLayer(source?.knowledgeLayer, 'core');
  const tax = KNOWLEDGE_TAXONOMY[normalizeCategory(source?.category, 'general')] || KNOWLEDGE_TAXONOMY.general;
  const defaultDays = layer === 'pulse' ? tax.pulseFreshnessDays : tax.coreFreshnessDays;
  const freshnessDays = Number(source?.freshnessDays) > 0 ? Number(source.freshnessDays) : (defaultDays || DEFAULT_FRESHNESS_DAYS);
  const stamp = source?.verifiedAt || source?.driveModifiedTime || source?.syncedAt || source?.updatedAt || source?.createdAt || '';
  const parsed = Date.parse(stamp);
  if (!Number.isFinite(parsed)) return { ageDays: null, freshnessDays, isStale: false };
  const ageDays = Math.max(0, Math.floor((nowMs - parsed) / DAY_MS));
  return { ageDays, freshnessDays, isStale: ageDays > freshnessDays };
}

export function sourceIdFromDriveId(driveId) {
  return `src_drive_${String(driveId || '').replace(/[^A-Za-z0-9_-]/g, '_')}`;
}

export async function upsertCompanySource(ctx, input = {}) {
  const db = ctx.defaultDb || ctx.db;
  const rawTitle = String(input.title || '').trim();
  if (!rawTitle) throw Object.assign(new Error('title is required'), { status: 400 });
  const nowMs = ctx.now ? ctx.now() : Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const id = String(
    input.id || (input.driveId ? sourceIdFromDriveId(input.driveId) : `src_${sha256(`${rawTitle}|${input.kind || 'manual_doc'}`).slice(0, 12)}`),
  ).replace(/[^A-Za-z0-9_.-]/g, '_');

  const existing = await db.read(`company_sources/${id}`).catch(() => null);
  const category = normalizeCategory(input.category || existing?.category || rawTitle);
  const knowledgeLayer = normalizeLayer(input.knowledgeLayer || existing?.knowledgeLayer || inferKnowledgeLayer({ ...input, title: rawTitle }));
  const kind = SOURCE_KINDS.includes(input.kind) ? input.kind : (existing?.kind || (input.driveId ? 'drive_doc' : 'manual_doc'));
  const tags = Array.isArray(input.tags) ? [...new Set(input.tags.map(String))] : (existing?.tags || []);
  const subcategory = String(input.subcategory ?? existing?.subcategory ?? '');

  const rawContent = input.content !== undefined
    ? String(input.content)
    : (existing?.chunks?.map((c) => c.text).join('\n\n') || existing?.summary || '');
  const strippedContent = stripAgentDisclaimers(rawContent);

  const activeConcepts = (input.applyConcepts === false || kind === 'drive_folder')
    ? []
    : (Array.isArray(input.concepts) ? input.concepts : await listCompanyConcepts(ctx).catch(() => []));
  const docMeta = { title: rawTitle, category, subcategory, kind, tags };
  const { values: normValues, normalizationsApplied: currentNorms } = normalizeObjectFieldsWithConcepts(
    {
      title: rawTitle,
      content: strippedContent,
      ...(input.summary !== undefined ? { summary: String(input.summary) } : {}),
      ...(input.abstract !== undefined ? { abstract: String(input.abstract) } : {}),
      ...(Array.isArray(input.keyFacts) && input.keyFacts.length ? { keyFacts: input.keyFacts } : {}),
    },
    ['title', 'content', 'summary', 'abstract', 'keyFacts'],
    activeConcepts,
    docMeta,
  );
  const title = normValues.title || rawTitle;
  const content = normValues.content;

  const abstracted = kind === 'drive_folder'
    ? {
      sha256: existing?.sha256 || '',
      charCount: 0,
      headings: [],
      summary: String(input.summary || existing?.summary || ''),
      abstract: String(input.abstract || input.summary || existing?.abstract || ''),
      keyFacts: Array.isArray(input.keyFacts) ? input.keyFacts : (existing?.keyFacts || []),
      keywords: Array.isArray(input.keywords) ? input.keywords : (existing?.keywords || []),
      chunks: [],
    }
    : abstractDocument(content, { title, category, knowledgeLayer });

  const tax = KNOWLEDGE_TAXONOMY[category] || KNOWLEDGE_TAXONOMY.general;
  const defaultFreshness = knowledgeLayer === 'pulse' ? tax.pulseFreshnessDays : tax.coreFreshnessDays;
  const mergedNorms = mergeNormalizationsApplied(input.priorNormalizationsApplied || existing?.normalizationsApplied || null, currentNorms);

  const record = {
    id,
    kind,
    knowledgeLayer,
    title,
    category,
    subcategory,
    driveId: String(input.driveId ?? existing?.driveId ?? ''),
    parentFolderId: String(input.parentFolderId ?? existing?.parentFolderId ?? ''),
    webViewLink: String(input.webViewLink ?? existing?.webViewLink ?? ''),
    mimeType: String(input.mimeType ?? existing?.mimeType ?? ''),
    syncMode: String(input.syncMode ?? existing?.syncMode ?? (input.importQa ? 'qa_sheet' : 'doc')),
    ownerEmail: String(input.ownerEmail ?? existing?.ownerEmail ?? ''),
    departmentOwner: String(input.departmentOwner ?? existing?.departmentOwner ?? ''),
    originType: String(input.originType ?? existing?.originType ?? (input.driveId ? 'drive' : 'manual')),
    originAgent: String(input.originAgent ?? existing?.originAgent ?? ''),
    feederId: String(input.feederId ?? existing?.feederId ?? ''),
    attachments: Array.isArray(input.attachments) ? input.attachments : (existing?.attachments || []),
    gcsObjects: Array.isArray(input.gcsObjects) ? input.gcsObjects : (existing?.gcsObjects || []),
    status: input.status || 'active',
    freshnessDays: Number(input.freshnessDays) > 0 ? Number(input.freshnessDays) : (existing?.freshnessDays || defaultFreshness || DEFAULT_FRESHNESS_DAYS),
    tags,
    notes: Array.isArray(input.notes) ? input.notes : (existing?.notes || []),
    summary: normValues.summary !== undefined ? normValues.summary : abstracted.summary,
    abstract: normValues.abstract !== undefined ? normValues.abstract : (abstracted.abstract || abstracted.summary),
    keyFacts: Array.isArray(normValues.keyFacts) && normValues.keyFacts.length ? normValues.keyFacts : abstracted.keyFacts,
    keywords: Array.isArray(input.keywords) && input.keywords.length ? input.keywords : abstracted.keywords,
    headings: abstracted.headings,
    chunks: abstracted.chunks,
    charCount: abstracted.charCount,
    sha256: abstracted.sha256,
    driveContentSha256: String(input.driveContentSha256 ?? existing?.driveContentSha256 ?? ''),
    driveModifiedTime: String(input.driveModifiedTime ?? existing?.driveModifiedTime ?? ''),
    syncedAt: input.syncedAt || nowIso,
    verifiedAt: input.verifiedAt || existing?.verifiedAt || nowIso,
    syncedBy: String(input.syncedBy || existing?.syncedBy || 'system'),
    ...(mergedNorms ? { normalizationsApplied: mergedNorms } : {}),
    isSimulation: Boolean(input.isSimulation ?? existing?.isSimulation),
    createdAt: existing?.createdAt || nowIso,
    updatedAt: nowIso,
  };
  await db.write(`company_sources/${id}`, record);
  return { ...record, ...evaluateSourceFreshness(record, nowMs) };
}

export async function promotePulseToCore(ctx, id, patch = {}) {
  const cur = await getCompanySource(ctx, id);
  if (!cur) return null;
  const nowIso = new Date(ctx.now ? ctx.now() : Date.now()).toISOString();
  const cat = normalizeCategory(patch.category || cur.category || 'general');
  const tax = KNOWLEDGE_TAXONOMY[cat] || KNOWLEDGE_TAXONOMY.general;
  return upsertCompanySource(ctx, {
    ...cur,
    id: cur.id,
    knowledgeLayer: 'core',
    category: cat,
    title: patch.title || cur.title,
    freshnessDays: Number(patch.freshnessDays) > 0 ? Number(patch.freshnessDays) : tax.coreFreshnessDays,
    verifiedAt: nowIso,
    syncedBy: patch.promotedBy || cur.syncedBy || 'curator',
    tags: [...new Set([...(cur.tags || []), 'promoted-from-pulse'])],
  });
}

export async function getCompanySource(ctx, id) {
  const db = ctx.defaultDb || ctx.db;
  const nowMs = ctx.now ? ctx.now() : Date.now();
  const doc = await db.read(`company_sources/${id}`);
  if (!doc) return null;
  const knowledgeLayer = normalizeLayer(doc.knowledgeLayer, 'core');
  return {
    ...doc,
    id: doc.id || id,
    knowledgeLayer,
    abstract: doc.abstract || doc.summary || '',
    keyFacts: Array.isArray(doc.keyFacts) ? doc.keyFacts : [],
    keywords: Array.isArray(doc.keywords) ? doc.keywords : [],
    notes: Array.isArray(doc.notes) ? doc.notes : [],
    noteCount: Array.isArray(doc.notes) ? doc.notes.length : 0,
    ...evaluateSourceFreshness({ ...doc, knowledgeLayer }, nowMs),
  };
}

export async function listCompanySources(ctx, { category = '', layer = '', sinceDays = 0, includeArchived = false } = {}) {
  const db = ctx.defaultDb || ctx.db;
  const nowMs = ctx.now ? ctx.now() : Date.now();
  const rows = await db.listCollection('company_sources', { pageSize: 400 }).catch(() => []);
  const catSet = category
    ? new Set(String(category).split(',').map((c) => normalizeCategory(c)).filter(Boolean))
    : null;
  const normLayer = layer && layer !== 'all' ? normalizeLayer(layer, '') : '';
  const cutoffMs = Number(sinceDays) > 0 ? nowMs - Number(sinceDays) * DAY_MS : 0;

  return rows
    .filter((r) => includeArchived || r.status !== 'archived')
    .map((r) => {
      const knowledgeLayer = normalizeLayer(r.knowledgeLayer, 'core');
      return {
        ...r,
        knowledgeLayer,
        abstract: r.abstract || r.summary || '',
        keyFacts: Array.isArray(r.keyFacts) ? r.keyFacts : [],
        keywords: Array.isArray(r.keywords) ? r.keywords : [],
        notes: Array.isArray(r.notes) ? r.notes : [],
        noteCount: Array.isArray(r.notes) ? r.notes.length : 0,
        ...evaluateSourceFreshness({ ...r, knowledgeLayer }, nowMs),
      };
    })
    .filter((r) => !catSet || catSet.has(r.category))
    .filter((r) => !normLayer || r.knowledgeLayer === normLayer)
    .filter((r) => {
      if (!cutoffMs) return true;
      const ms = Date.parse(r.updatedAt || r.createdAt || '');
      return !Number.isFinite(ms) || ms >= cutoffMs;
    })
    .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
}

export async function archiveCompanySource(ctx, id) {
  const db = ctx.defaultDb || ctx.db;
  const nowMs = ctx.now ? ctx.now() : Date.now();
  const cur = await db.read(`company_sources/${id}`);
  if (!cur) return null;
  const updated = { ...cur, status: 'archived', updatedAt: new Date(nowMs).toISOString() };
  await db.write(`company_sources/${id}`, updated);
  return updated;
}

export async function upsertCompanyPrecedent(ctx, input = {}) {
  const db = ctx.defaultDb || ctx.db;
  const rawQuestion = String(input.question || '').trim();
  const rawAnswer = String(input.approvedAnswer || input.answer || '').trim();
  if (!rawQuestion || !rawAnswer) {
    throw Object.assign(new Error('question and approvedAnswer are required'), { status: 400 });
  }
  const nowMs = ctx.now ? ctx.now() : Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const redactTerms = Array.isArray(input.redactTerms) ? input.redactTerms : [];
  const baseQuestion = sanitizePrecedentText(rawQuestion, { redactTerms });
  const baseAnswer = sanitizePrecedentText(stripAgentDisclaimers(rawAnswer), { redactTerms });
  const baseFallback = sanitizePrecedentText(stripAgentDisclaimers(input.fallbackPosition ?? ''), { redactTerms });

  const id = String(
    input.id || `prec_${sha256(`${baseQuestion}|${input.category || 'general'}`).slice(0, 12)}`,
  ).replace(/[^A-Za-z0-9_.-]/g, '_');

  const existing = await db.read(`company_precedents/${id}`).catch(() => null);
  const category = normalizeCategory(input.category || existing?.category || baseQuestion);
  const tags = Array.isArray(input.tags) ? [...new Set(input.tags.map(String))] : (existing?.tags || []);
  const activeConcepts = input.applyConcepts === false
    ? []
    : (Array.isArray(input.concepts) ? input.concepts : await listCompanyConcepts(ctx).catch(() => []));
  const docMeta = { title: baseQuestion, category, kind: 'precedent', tags };
  const { values: normValues, normalizationsApplied: currentNorms } = normalizeObjectFieldsWithConcepts(
    {
      question: baseQuestion,
      approvedAnswer: baseAnswer,
      fallbackPosition: baseFallback || (existing?.fallbackPosition ?? ''),
    },
    ['question', 'approvedAnswer', 'fallbackPosition'],
    activeConcepts,
    docMeta,
  );
  const mergedNorms = mergeNormalizationsApplied(input.priorNormalizationsApplied || existing?.normalizationsApplied || null, currentNorms);

  const record = {
    id,
    knowledgeLayer: 'core',
    category,
    topic: String(input.topic ?? existing?.topic ?? ''),
    question: normValues.question,
    approvedAnswer: normValues.approvedAnswer,
    fallbackPosition: normValues.fallbackPosition,
    sourceDocIds: Array.isArray(input.sourceDocIds) ? [...new Set(input.sourceDocIds.filter(Boolean))] : (existing?.sourceDocIds || []),
    supportingQuotes: Array.isArray(input.supportingQuotes) ? input.supportingQuotes : (existing?.supportingQuotes || []),
    sourceOrigin: String(input.sourceOrigin || existing?.sourceOrigin || 'curator_approved'),
    sourceRef: String(input.sourceRef || existing?.sourceRef || ''),
    approvedBy: String(input.approvedBy || existing?.approvedBy || 'curator'),
    verifiedAt: input.verifiedAt || nowIso,
    tags,
    notes: Array.isArray(input.notes) ? input.notes : (existing?.notes || []),
    status: input.status || 'active',
    supersededBy: String(input.supersededBy ?? existing?.supersededBy ?? ''),
    retiredReason: String(input.retiredReason ?? existing?.retiredReason ?? ''),
    ...(mergedNorms ? { normalizationsApplied: mergedNorms } : {}),
    isSimulation: Boolean(input.isSimulation ?? existing?.isSimulation),
    createdAt: existing?.createdAt || nowIso,
    updatedAt: nowIso,
  };
  await db.write(`company_precedents/${id}`, record);
  return record;
}

export async function listCompanyPrecedents(ctx, { category = '', includeRetired = false } = {}) {
  const db = ctx.defaultDb || ctx.db;
  const rows = await db.listCollection('company_precedents', { pageSize: 400 }).catch(() => []);
  const catSet = category
    ? new Set(String(category).split(',').map((c) => normalizeCategory(c)).filter(Boolean))
    : null;
  return rows
    .filter((r) => includeRetired || r.status !== 'retired')
    .filter((r) => !catSet || catSet.has(normalizeCategory(r.category, 'general')))
    .map((r) => ({
      ...r,
      knowledgeLayer: 'core',
      notes: Array.isArray(r.notes) ? r.notes : [],
      noteCount: Array.isArray(r.notes) ? r.notes.length : 0,
    }))
    .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
}

export async function retireCompanyPrecedent(ctx, id, { reason = '', supersededBy = '' } = {}) {
  const db = ctx.defaultDb || ctx.db;
  const nowMs = ctx.now ? ctx.now() : Date.now();
  const cur = await db.read(`company_precedents/${id}`);
  if (!cur) return null;
  const updated = {
    ...cur,
    status: 'retired',
    retiredReason: String(reason || '').trim(),
    ...(supersededBy ? { supersededBy } : {}),
    updatedAt: new Date(nowMs).toISOString(),
  };
  await db.write(`company_precedents/${id}`, updated);
  return updated;
}

export async function addKnowledgeNote(ctx, { itemId, kind = 'source', text, author = {} } = {}) {
  const id = String(itemId || '').trim();
  const cleanKind = kind === 'precedent' ? 'precedent' : 'source';
  const cleanText = String(text || '').trim();
  if (!id) throw Object.assign(new Error('itemId is required'), { status: 400 });
  if (!cleanText) throw Object.assign(new Error('note text is required'), { status: 400 });
  if (cleanText.length > 4000) throw Object.assign(new Error('note text must be 4000 characters or less'), { status: 400 });

  const db = ctx.defaultDb || ctx.db;
  const col = cleanKind === 'precedent' ? 'company_precedents' : 'company_sources';
  const existing = await db.read(`${col}/${id}`);
  if (!existing) throw Object.assign(new Error(`${cleanKind === 'precedent' ? 'Precedent' : 'Source'} not found`), { status: 404 });

  const nowIso = new Date(ctx.now ? ctx.now() : Date.now()).toISOString();
  const authorEmail = String(author?.email || 'curator@example.com').trim();
  const authorName = String(author?.name || authorEmail.split('@')[0] || 'Reviewer').trim();
  const note = {
    id: `note_${randomUUID().slice(0, 10)}`,
    text: cleanText,
    authorEmail,
    authorName,
    createdAt: nowIso,
  };
  const notes = [...(Array.isArray(existing.notes) ? existing.notes : []), note];
  const updated = { ...existing, notes, updatedAt: nowIso };
  await db.write(`${col}/${id}`, updated);
  return { item: updated, note, notes };
}

export async function deleteKnowledgeNote(ctx, { itemId, kind = 'source', noteId, actor = {} } = {}) {
  const id = String(itemId || '').trim();
  const nid = String(noteId || '').trim();
  const cleanKind = kind === 'precedent' ? 'precedent' : 'source';
  if (!id || !nid) throw Object.assign(new Error('itemId and noteId are required'), { status: 400 });

  const db = ctx.defaultDb || ctx.db;
  const col = cleanKind === 'precedent' ? 'company_precedents' : 'company_sources';
  const existing = await db.read(`${col}/${id}`);
  if (!existing) throw Object.assign(new Error(`${cleanKind === 'precedent' ? 'Precedent' : 'Source'} not found`), { status: 404 });

  const notesList = Array.isArray(existing.notes) ? existing.notes : [];
  const target = notesList.find((n) => n.id === nid);
  if (!target) throw Object.assign(new Error('Note not found'), { status: 404 });

  const isPrivileged = actor?.role === 'admin' || actor?.role === 'curator';
  const isAuthor = actor?.email && target.authorEmail && actor.email.toLowerCase() === target.authorEmail.toLowerCase();
  if (!isPrivileged && !isAuthor) {
    throw Object.assign(new Error('Forbidden: only the note author or an admin/curator may delete this note'), { status: 403 });
  }

  const nowIso = new Date(ctx.now ? ctx.now() : Date.now()).toISOString();
  const notes = notesList.filter((n) => n.id !== nid);
  const updated = { ...existing, notes, updatedAt: nowIso };
  await db.write(`${col}/${id}`, updated);
  return { item: updated, notes };
}

export function computeKnowledgeFacets(sources = [], precedents = []) {
  const byCategory = {};
  for (const cat of KNOWLEDGE_CATEGORIES) {
    const tax = KNOWLEDGE_TAXONOMY[cat];
    byCategory[cat] = {
      id: cat,
      label: tax.label,
      shortLabel: tax.shortLabel,
      description: tax.description,
      coreSources: 0,
      pulseUpdates: 0,
      precedents: 0,
      stale: 0,
      total: 0,
    };
  }
  const byLayer = { core: 0, pulse: 0 };
  const byKind = { sources: 0, precedents: precedents.length };

  for (const s of sources) {
    if (s.kind === 'drive_folder') continue;
    const cat = byCategory[s.category] ? s.category : 'general';
    const layer = normalizeLayer(s.knowledgeLayer, 'core');
    byKind.sources += 1;
    byLayer[layer] += 1;
    if (layer === 'pulse') byCategory[cat].pulseUpdates += 1;
    else byCategory[cat].coreSources += 1;
    if (s.isStale) byCategory[cat].stale += 1;
    byCategory[cat].total += 1;
  }

  for (const p of precedents) {
    const cat = normalizeCategory(p.category, 'general');
    byLayer.core += 1;
    byCategory[cat].precedents += 1;
    byCategory[cat].total += 1;
  }

  return {
    byLayer,
    byKind,
    byCategory,
  };
}

function tokenizeQuery(query) {
  const raw = String(query || '').toLowerCase().split(/[^a-z0-9_.-]+/).filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
  return [...new Set(raw)];
}

function scoreTextOverlap(text, terms, fullLower) {
  if (!text) return 0;
  const hay = text.toLowerCase();
  let score = 0;
  for (const term of terms) {
    if (hay.includes(term)) score += term.length >= 5 ? 3 : 2;
  }
  if (fullLower.length >= 6 && hay.includes(fullLower)) score += 6;
  return score;
}

export async function searchCompanyKnowledge(
  ctx,
  { query = '', category = '', layer = 'all', kind = 'all', freshOnly = false, sinceDays = 0, limit = 10, includeFacets = false } = {},
) {
  const qStr = String(query || '').trim();
  const normLayer = layer && layer !== 'all' ? normalizeLayer(layer, '') : '';
  const wantSources = kind === 'all' || kind === 'sources' || kind === 'source';
  const wantPrecedents = (kind === 'all' || kind === 'precedents' || kind === 'precedent') && normLayer !== 'pulse';

  const [concepts, sources, precedents] = await Promise.all([
    qStr ? listCompanyConcepts(ctx).catch(() => []) : [],
    wantSources ? listCompanySources(ctx, { category, layer: normLayer, sinceDays }) : [],
    wantPrecedents ? listCompanyPrecedents(ctx, { category }) : [],
  ]);

  const { expandedQuery } = expandQueryWithConcepts(qStr, concepts);
  const terms = tokenizeQuery(expandedQuery);
  const fullLower = qStr.toLowerCase();

  const nowMs = ctx.now ? ctx.now() : Date.now();
  const hits = [];

  for (const p of precedents) {
    const pNotesText = (p.notes || []).map((n) => n.text).join(' ');
    const titleScore = scoreTextOverlap(`${p.topic} ${p.question} ${(p.tags || []).join(' ')}`, terms, fullLower) * 2.0;
    const answerScore = scoreTextOverlap(`${p.approvedAnswer} ${p.fallbackPosition} ${pNotesText}`, terms, fullLower);
    const total = terms.length === 0 ? 1 : titleScore + answerScore;
    if (terms.length > 0 && total <= 0) continue;
    hits.push({
      hitType: 'precedent',
      knowledgeLayer: 'core',
      id: p.id,
      driveId: '',
      webViewLink: '',
      title: p.question,
      category: normalizeCategory(p.category, 'general'),
      section: p.topic || p.category,
      abstract: String(p.approvedAnswer || '').slice(0, 320),
      keyFacts: p.fallbackPosition ? [p.approvedAnswer, `Fallback: ${p.fallbackPosition}`] : [p.approvedAnswer],
      snippet: `${p.approvedAnswer}${p.fallbackPosition ? ` | Fallback: ${p.fallbackPosition}` : ''}`.slice(0, 600),
      score: Number((total + 1.8).toFixed(2)),
      isStale: false,
      ageDays: 0,
      approvedBy: p.approvedBy || '',
      verifiedAt: p.verifiedAt || '',
      updatedAt: p.updatedAt || '',
      originType: p.sourceOrigin || 'curator_approved',
      originAgent: '',
      fallbackPosition: p.fallbackPosition || '',
      sourceDocIds: p.sourceDocIds || [],
      sourceRef: p.sourceRef || '',
      notes: Array.isArray(p.notes) ? p.notes : [],
      noteCount: Array.isArray(p.notes) ? p.notes.length : 0,
    });
  }

  for (const s of sources) {
    if (s.kind === 'drive_folder') continue;
    if (freshOnly && s.isStale) continue;
    const titleWeight = scoreTextOverlap(s.title, terms, fullLower) * 2.0;
    const metaWeight = scoreTextOverlap(`${(s.tags || []).join(' ')} ${(s.keywords || []).join(' ')} ${(s.headings || []).join(' ')}`, terms, fullLower) * 1.4;
    const sNotesText = (s.notes || []).map((n) => n.text).join(' ');
    const abstractWeight = scoreTextOverlap(`${s.abstract || s.summary} ${(s.keyFacts || []).join(' ')} ${sNotesText}`, terms, fullLower) * 1.3;
    let bestChunk = { section: s.headings?.[0] || 'Summary', text: s.abstract || s.summary || '' };
    let bestChunkScore = 0;
    for (const chunk of s.chunks || []) {
      const sc = scoreTextOverlap(`${chunk.section || chunk.heading} ${chunk.text}`, terms, fullLower);
      if (sc > bestChunkScore) {
        bestChunkScore = sc;
        bestChunk = chunk;
      }
    }
    const base = terms.length === 0 ? 1 : titleWeight + metaWeight + abstractWeight + bestChunkScore;
    if (terms.length > 0 && base <= 0) continue;

    let adjusted = s.isStale ? base * 0.8 : base;
    if (s.knowledgeLayer === 'pulse') {
      const updatedMs = Date.parse(s.updatedAt || s.syncedAt || '');
      const ageDays = Number.isFinite(updatedMs) ? Math.max(0, (nowMs - updatedMs) / DAY_MS) : 99;
      if (ageDays <= 7) adjusted += 2.5;
      else if (ageDays <= 30) adjusted += 1.0;
    } else if (!s.isStale) {
      adjusted += 0.8;
      const charLen = Number(s.charCount) || 0;
      if (charLen >= 1000) adjusted += 1.5;
      else if (s.originType === 'vanta_connector' && String(s.id || '').startsWith('src_vanta_policy_') && charLen < 500) {
        adjusted -= 1.5;
      }
    }

    hits.push({
      hitType: 'source',
      knowledgeLayer: normalizeLayer(s.knowledgeLayer, 'core'),
      id: s.id,
      driveId: s.driveId || '',
      webViewLink: s.webViewLink || '',
      title: s.title,
      category: s.category,
      section: bestChunk.section || bestChunk.heading || 'Overview',
      abstract: s.abstract || s.summary || '',
      keyFacts: Array.isArray(s.keyFacts) ? s.keyFacts : [],
      snippet: String(bestChunk.text || s.abstract || s.summary || '').slice(0, 650),
      score: Number(adjusted.toFixed(2)),
      isStale: Boolean(s.isStale),
      ageDays: s.ageDays ?? null,
      approvedBy: '',
      verifiedAt: s.verifiedAt || s.syncedAt || '',
      updatedAt: s.updatedAt || '',
      originType: s.originType || (s.driveId ? 'drive' : 'manual'),
      originAgent: s.originAgent || '',
      fallbackPosition: '',
      sourceDocIds: s.driveId ? [s.driveId] : [],
      sourceRef: s.driveId ? `drive:${s.driveId}` : s.id,
      notes: Array.isArray(s.notes) ? s.notes : [],
      noteCount: Array.isArray(s.notes) ? s.notes.length : 0,
    });
  }

  const ranked = hits
    .sort((a, b) => b.score - a.score || String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))
    .slice(0, Math.max(1, Math.min(Number(limit) || 10, 50)));

  if (!includeFacets) return ranked;
  return {
    hits: ranked,
    facets: computeKnowledgeFacets(sources, precedents),
  };
}

/**
 * Deterministically applies active canonical concept rules across existing published sources,
 * precedents, and pending review proposals while preserving raw submission provenance and skipping
 * protected legal documents. Zero LLM calls.
 */
export async function applyConceptsToExistingKnowledge(ctx, { actor = {}, dryRun = false, includePendingReviews = true } = {}) {
  const concepts = await listCompanyConcepts(ctx).catch(() => []);
  if (concepts.length === 0) {
    return {
      ok: true,
      activeConcepts: 0,
      dryRun: Boolean(dryRun),
      sourcesUpdated: 0,
      precedentsUpdated: 0,
      pendingReviewsUpdated: 0,
      skippedProtected: 0,
      totalReplacements: 0,
      totalFlags: 0,
      changes: [],
    };
  }

  const nowIso = new Date(ctx.now ? ctx.now() : Date.now()).toISOString();
  const defaultDb = ctx.defaultDb || ctx.db;
  const changes = [];
  let sourcesUpdated = 0;
  let precedentsUpdated = 0;
  let pendingReviewsUpdated = 0;
  let skippedProtected = 0;
  let totalReplacements = 0;
  let totalFlags = 0;

  const sources = await listCompanySources(ctx);
  for (const s of sources) {
    if (s.kind === 'drive_folder') continue;
    const rawContent = s.chunks?.map((c) => c.text).join('\n\n') || s.summary || '';
    const docMeta = {
      title: s.title,
      category: s.category,
      subcategory: s.subcategory,
      kind: s.kind,
      tags: s.tags,
    };
    const { values: normValues, normalizationsApplied: curNorm } = normalizeObjectFieldsWithConcepts(
      {
        title: s.title,
        content: rawContent,
        abstract: s.abstract || s.summary || '',
        keyFacts: Array.isArray(s.keyFacts) ? s.keyFacts : [],
      },
      ['title', 'content', 'abstract', 'keyFacts'],
      concepts,
      docMeta,
    );
    if (curNorm?.protectedDoc) skippedProtected += 1;
    if (!curNorm) continue;
    totalReplacements += curNorm.totalReplacements || 0;
    totalFlags += curNorm.totalFlags || 0;
    const changed = normValues.title !== s.title
      || normValues.content !== rawContent
      || normValues.abstract !== (s.abstract || s.summary || '')
      || JSON.stringify(normValues.keyFacts) !== JSON.stringify(Array.isArray(s.keyFacts) ? s.keyFacts : []);
    if (changed && !dryRun) {
      await upsertCompanySource(ctx, {
        ...s,
        title: normValues.title,
        content: normValues.content,
        abstract: normValues.abstract,
        keyFacts: normValues.keyFacts,
        concepts,
        priorNormalizationsApplied: mergeNormalizationsApplied(s.normalizationsApplied, curNorm),
        syncedBy: String(actor?.email || s.syncedBy || 'concept-backfill'),
      });
    }
    if (changed) {
      sourcesUpdated += 1;
      if (changes.length < 50) {
        changes.push({ entityType: 'source', id: s.id, title: normValues.title, replacements: curNorm.replacements, flags: curNorm.flags });
      }
    } else if ((curNorm.totalFlags || 0) > 0 && changes.length < 50) {
      changes.push({ entityType: 'source', id: s.id, title: s.title, replacements: [], flags: curNorm.flags });
    }
  }

  const precedents = await listCompanyPrecedents(ctx);
  for (const p of precedents) {
    const docMeta = { title: p.question, category: p.category, kind: 'precedent', tags: p.tags };
    const { values: normValues, normalizationsApplied: curNorm } = normalizeObjectFieldsWithConcepts(
      {
        question: p.question,
        approvedAnswer: p.approvedAnswer,
        fallbackPosition: p.fallbackPosition || '',
      },
      ['question', 'approvedAnswer', 'fallbackPosition'],
      concepts,
      docMeta,
    );
    if (curNorm?.protectedDoc) skippedProtected += 1;
    if (!curNorm) continue;
    totalReplacements += curNorm.totalReplacements || 0;
    totalFlags += curNorm.totalFlags || 0;
    const changed = normValues.question !== p.question
      || normValues.approvedAnswer !== p.approvedAnswer
      || normValues.fallbackPosition !== (p.fallbackPosition || '');
    if (changed && !dryRun) {
      await upsertCompanyPrecedent(ctx, {
        ...p,
        question: normValues.question,
        approvedAnswer: normValues.approvedAnswer,
        fallbackPosition: normValues.fallbackPosition,
        concepts,
        priorNormalizationsApplied: mergeNormalizationsApplied(p.normalizationsApplied, curNorm),
      });
    }
    if (changed) {
      precedentsUpdated += 1;
      if (changes.length < 50) {
        changes.push({ entityType: 'precedent', id: p.id, title: normValues.question, replacements: curNorm.replacements, flags: curNorm.flags });
      }
    }
  }

  if (includePendingReviews && ctx.db) {
    const reviews = await ctx.db.listCollection('kb_reviews', { pageSize: 300 }).catch(() => []);
    for (const r of reviews) {
      if ((r.status !== 'pending' && r.status !== 'revision_requested') || r.actionType === 'publish_concept') continue;
      const prop = r.sanitizedProposal || {};
      const docMeta = {
        title: prop.title || r.title,
        category: prop.category || 'general',
        subcategory: prop.subcategory || '',
        kind: prop.kind || '',
        tags: prop.tags || [],
      };
      const { values: normRev, normalizationsApplied: revNorm } = normalizeObjectFieldsWithConcepts(
        {
          title: r.title || '',
          executiveSummary: r.executiveSummary || '',
        },
        ['title', 'executiveSummary'],
        concepts,
        docMeta,
      );
      const { values: normProp, normalizationsApplied: propNorm } = normalizeObjectFieldsWithConcepts(
        prop,
        ['title', 'content', 'abstract', 'keyFacts', 'question', 'approvedAnswer', 'fallbackPosition'],
        concepts,
        docMeta,
      );
      const curNorm = mergeNormalizationsApplied(revNorm, propNorm);
      if (curNorm?.protectedDoc) skippedProtected += 1;
      if (!curNorm) continue;
      totalReplacements += curNorm.totalReplacements || 0;
      totalFlags += curNorm.totalFlags || 0;
      const changed = normRev.title !== (r.title || '')
        || normRev.executiveSummary !== (r.executiveSummary || '')
        || JSON.stringify(normProp) !== JSON.stringify(prop);
      if (changed && !dryRun) {
        await ctx.db.write(`kb_reviews/${r.id}`, {
          ...r,
          title: normRev.title,
          executiveSummary: normRev.executiveSummary,
          sanitizedProposal: normProp,
          normalizationsApplied: mergeNormalizationsApplied(r.normalizationsApplied, curNorm),
          updatedAt: nowIso,
        });
      }
      if (changed) {
        pendingReviewsUpdated += 1;
        if (changes.length < 50) {
          changes.push({ entityType: 'pending_review', id: r.id, title: normRev.title, replacements: curNorm.replacements, flags: curNorm.flags });
        }
      }
    }
  }

  // Keep raw kb_submissions.rawPayload untouched for provenance even when reviews are cleaned.
  void defaultDb;

  return {
    ok: true,
    activeConcepts: concepts.length,
    dryRun: Boolean(dryRun),
    sourcesUpdated,
    precedentsUpdated,
    pendingReviewsUpdated,
    skippedProtected,
    totalReplacements,
    totalFlags,
    changes,
  };
}
