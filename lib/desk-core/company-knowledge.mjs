// lib/desk-core/company-knowledge.mjs: Canonical Company Knowledge & Precedent store on
// host `(default)/company_sources` and `(default)/company_precedents`, shared read-contract with
// Paraclete VM (`agent/work/company-knowledge.mjs`) and connected departmental desks.

import { createHash } from 'node:crypto';

export const KNOWLEDGE_CATEGORIES = Object.freeze([
  'product',
  'security',
  'privacy',
  'legal',
  'finance',
  'operations',
  'general',
]);

export const SOURCE_KINDS = Object.freeze([
  'drive_folder',
  'drive_doc',
  'drive_sheet',
  'drive_slides',
  'drive_file',
  'manual_doc',
  'url_ref',
]);

export const DEFAULT_FRESHNESS_DAYS = 90;
const DAY_MS = 86_400_000;
const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'your', 'are', 'was', 'were', 'have',
  'has', 'had', 'not', 'but', 'can', 'will', 'all', 'any', 'our', 'about', 'what', 'when',
  'where', 'how', 'please', 'does', 'into', 'they', 'their', 'which', 'also', 'than',
]);

export function sha256(text) {
  return createHash('sha256').update(String(text || ''), 'utf8').digest('hex');
}

export function normalizeCategory(category, fallback = 'general') {
  const raw = String(category || '').trim().toLowerCase();
  if (!raw) return fallback;
  if (KNOWLEDGE_CATEGORIES.includes(raw)) return raw;
  if (/prod|arch|spec|roadmap|feature|api|platform/.test(raw)) return 'product';
  if (/sec|soc|iso|kms|encrypt|compliance|trust|infosec/.test(raw)) return 'security';
  if (/priv|gdpr|ccpa|dsar|dpa|pii|subprocessor/.test(raw)) return 'privacy';
  if (/legal|contract|msa|nda|playbook|policy|corp|counsel|governance/.test(raw)) return 'legal';
  if (/fin|bill|invoic|tax|procure|budget|accounting/.test(raw)) return 'finance';
  if (/ops|oper|runbook|incident|devops|support|hr|people/.test(raw)) return 'operations';
  return fallback;
}

export function chunkDocumentText(text, { maxChunks = 24, maxChunkChars = 3200 } = {}) {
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

export function evaluateSourceFreshness(source, nowMs = Date.now()) {
  const freshnessDays = Number(source?.freshnessDays) > 0 ? Number(source.freshnessDays) : DEFAULT_FRESHNESS_DAYS;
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
  const title = String(input.title || '').trim();
  if (!title) throw Object.assign(new Error('title is required'), { status: 400 });
  const nowMs = ctx.now ? ctx.now() : Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const id = String(
    input.id || (input.driveId ? sourceIdFromDriveId(input.driveId) : `src_${sha256(`${title}|${input.kind || 'manual_doc'}`).slice(0, 12)}`),
  ).replace(/[^A-Za-z0-9_.-]/g, '_');

  const existing = await db.read(`company_sources/${id}`).catch(() => null);
  const content = input.content !== undefined ? String(input.content) : (existing?.content || '');
  const chunked = input.kind === 'drive_folder'
    ? { sha256: existing?.sha256 || '', charCount: 0, headings: [], summary: String(input.summary || existing?.summary || ''), chunks: [] }
    : chunkDocumentText(content);

  const kind = SOURCE_KINDS.includes(input.kind) ? input.kind : (existing?.kind || (input.driveId ? 'drive_doc' : 'manual_doc'));
  const record = {
    id,
    kind,
    title,
    category: normalizeCategory(input.category || existing?.category || title),
    driveId: String(input.driveId ?? existing?.driveId ?? ''),
    parentFolderId: String(input.parentFolderId ?? existing?.parentFolderId ?? ''),
    webViewLink: String(input.webViewLink ?? existing?.webViewLink ?? ''),
    mimeType: String(input.mimeType ?? existing?.mimeType ?? ''),
    syncMode: String(input.syncMode ?? existing?.syncMode ?? (input.importQa ? 'qa_sheet' : 'doc')),
    ownerEmail: String(input.ownerEmail ?? existing?.ownerEmail ?? ''),
    departmentOwner: String(input.departmentOwner ?? existing?.departmentOwner ?? ''),
    status: input.status || 'active',
    freshnessDays: Number(input.freshnessDays) > 0 ? Number(input.freshnessDays) : (existing?.freshnessDays || DEFAULT_FRESHNESS_DAYS),
    tags: Array.isArray(input.tags) ? input.tags.map(String) : (existing?.tags || []),
    summary: input.summary !== undefined ? String(input.summary) : chunked.summary,
    headings: chunked.headings,
    chunks: chunked.chunks,
    charCount: chunked.charCount,
    sha256: chunked.sha256,
    driveModifiedTime: String(input.driveModifiedTime ?? existing?.driveModifiedTime ?? ''),
    syncedAt: input.syncedAt || nowIso,
    verifiedAt: input.verifiedAt || existing?.verifiedAt || nowIso,
    syncedBy: String(input.syncedBy || existing?.syncedBy || 'system'),
    isSimulation: Boolean(input.isSimulation ?? existing?.isSimulation),
    createdAt: existing?.createdAt || nowIso,
    updatedAt: nowIso,
  };
  await db.write(`company_sources/${id}`, record);
  return { ...record, ...evaluateSourceFreshness(record, nowMs) };
}

export async function getCompanySource(ctx, id) {
  const db = ctx.defaultDb || ctx.db;
  const nowMs = ctx.now ? ctx.now() : Date.now();
  const doc = await db.read(`company_sources/${id}`);
  if (!doc) return null;
  return { ...doc, id: doc.id || id, ...evaluateSourceFreshness(doc, nowMs) };
}

export async function listCompanySources(ctx, { category = '', includeArchived = false } = {}) {
  const db = ctx.defaultDb || ctx.db;
  const nowMs = ctx.now ? ctx.now() : Date.now();
  const rows = await db.listCollection('company_sources', { pageSize: 300 }).catch(() => []);
  const normCat = category ? normalizeCategory(category) : '';
  return rows
    .filter((r) => includeArchived || r.status !== 'archived')
    .filter((r) => !normCat || r.category === normCat)
    .map((r) => ({ ...r, ...evaluateSourceFreshness(r, nowMs) }))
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
  const question = sanitizePrecedentText(rawQuestion, { redactTerms });
  const approvedAnswer = sanitizePrecedentText(rawAnswer, { redactTerms });
  const fallbackPosition = sanitizePrecedentText(input.fallbackPosition ?? '', { redactTerms });

  const id = String(
    input.id || `prec_${sha256(`${question}|${input.category || 'general'}`).slice(0, 12)}`,
  ).replace(/[^A-Za-z0-9_.-]/g, '_');

  const existing = await db.read(`company_precedents/${id}`).catch(() => null);
  const record = {
    id,
    category: normalizeCategory(input.category || existing?.category || question),
    topic: String(input.topic ?? existing?.topic ?? ''),
    question,
    approvedAnswer,
    fallbackPosition: fallbackPosition || (existing?.fallbackPosition ?? ''),
    sourceDocIds: Array.isArray(input.sourceDocIds) ? [...new Set(input.sourceDocIds.filter(Boolean))] : (existing?.sourceDocIds || []),
    supportingQuotes: Array.isArray(input.supportingQuotes) ? input.supportingQuotes : (existing?.supportingQuotes || []),
    sourceOrigin: String(input.sourceOrigin || existing?.sourceOrigin || 'curator_approved'),
    sourceRef: String(input.sourceRef || existing?.sourceRef || ''),
    approvedBy: String(input.approvedBy || existing?.approvedBy || 'curator'),
    verifiedAt: input.verifiedAt || nowIso,
    tags: Array.isArray(input.tags) ? [...new Set(input.tags.map(String))] : (existing?.tags || []),
    status: input.status || 'active',
    supersededBy: String(input.supersededBy ?? existing?.supersededBy ?? ''),
    retiredReason: String(input.retiredReason ?? existing?.retiredReason ?? ''),
    isSimulation: Boolean(input.isSimulation ?? existing?.isSimulation),
    createdAt: existing?.createdAt || nowIso,
    updatedAt: nowIso,
  };
  await db.write(`company_precedents/${id}`, record);
  return record;
}

export async function listCompanyPrecedents(ctx, { category = '', includeRetired = false } = {}) {
  const db = ctx.defaultDb || ctx.db;
  const rows = await db.listCollection('company_precedents', { pageSize: 300 }).catch(() => []);
  const normCat = category ? normalizeCategory(category) : '';
  return rows
    .filter((r) => includeRetired || r.status !== 'retired')
    .filter((r) => !normCat || r.category === normCat)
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

export async function searchCompanyKnowledge(ctx, { query = '', category = '', kind = 'all', limit = 10 } = {}) {
  const qStr = String(query || '').trim();
  const terms = tokenizeQuery(qStr);
  const fullLower = qStr.toLowerCase();
  const wantSources = kind === 'all' || kind === 'sources' || kind === 'source';
  const wantPrecedents = kind === 'all' || kind === 'precedents' || kind === 'precedent';

  const [sources, precedents] = await Promise.all([
    wantSources ? listCompanySources(ctx, { category }) : [],
    wantPrecedents ? listCompanyPrecedents(ctx, { category }) : [],
  ]);

  const hits = [];

  for (const p of precedents) {
    const titleScore = scoreTextOverlap(`${p.topic} ${p.question} ${(p.tags || []).join(' ')}`, terms, fullLower) * 1.5;
    const answerScore = scoreTextOverlap(`${p.approvedAnswer} ${p.fallbackPosition}`, terms, fullLower);
    const total = terms.length === 0 ? 1 : titleScore + answerScore;
    if (terms.length > 0 && total <= 0) continue;
    hits.push({
      hitType: 'precedent',
      id: p.id,
      driveId: '',
      webViewLink: '',
      title: p.question,
      category: p.category,
      section: p.topic || p.category,
      snippet: `${p.approvedAnswer}${p.fallbackPosition ? ` | Fallback: ${p.fallbackPosition}` : ''}`.slice(0, 600),
      score: Number((total + 1.5).toFixed(2)),
      isStale: false,
      ageDays: 0,
      approvedBy: p.approvedBy || '',
      verifiedAt: p.verifiedAt || '',
      fallbackPosition: p.fallbackPosition || '',
      sourceDocIds: p.sourceDocIds || [],
      sourceRef: p.sourceRef || '',
    });
  }

  for (const s of sources) {
    if (s.kind === 'drive_folder') continue;
    const metaScore = scoreTextOverlap(`${s.title} ${(s.headings || []).join(' ')} ${(s.tags || []).join(' ')} ${s.summary}`, terms, fullLower) * 1.3;
    let bestChunk = { section: s.headings?.[0] || 'Summary', text: s.summary || '' };
    let bestChunkScore = 0;
    for (const chunk of s.chunks || []) {
      const sc = scoreTextOverlap(`${chunk.section || chunk.heading} ${chunk.text}`, terms, fullLower);
      if (sc > bestChunkScore) {
        bestChunkScore = sc;
        bestChunk = chunk;
      }
    }
    const total = terms.length === 0 ? 1 : metaScore + bestChunkScore;
    if (terms.length > 0 && total <= 0) continue;
    const adjusted = s.isStale ? total * 0.85 : total;
    hits.push({
      hitType: 'source',
      id: s.id,
      driveId: s.driveId || '',
      webViewLink: s.webViewLink || '',
      title: s.title,
      category: s.category,
      section: bestChunk.section || bestChunk.heading || 'Overview',
      snippet: String(bestChunk.text || s.summary || '').slice(0, 650),
      score: Number(adjusted.toFixed(2)),
      isStale: Boolean(s.isStale),
      ageDays: s.ageDays ?? null,
      approvedBy: '',
      verifiedAt: s.verifiedAt || s.syncedAt || '',
      fallbackPosition: '',
      sourceDocIds: s.driveId ? [s.driveId] : [],
      sourceRef: s.driveId ? `drive:${s.driveId}` : s.id,
    });
  }

  return hits
    .sort((a, b) => b.score - a.score || (a.hitType === 'precedent' ? -1 : 1))
    .slice(0, Math.max(1, Math.min(Number(limit) || 10, 50)));
}
