// lib/kb/anomalies.mjs: Generic repeat-ingestion ledger, loop detection, and multi-feeder
// echo diagnostics for Knowledge Desk intake, Drive watch, and peer-agent engagements.

import { sha256 } from '../desk-core/company-knowledge.mjs';

const DAY_MS = 86_400_000;
const ANOMALY_COOLDOWN_MS = 6 * 3_600_000;

/** Normalizes notification/forward prefixes and quotes for generic title matching. */
export function normalizeSubjectTitle(raw) {
  let s = String(raw || '').trim().toLowerCase();
  s = s.replace(/^(?:re|fwd|fw):\s*/gi, '');
  s = s.replace(/^(?:folder|document|spreadsheet|presentation|file|item)\s+shared\s+with\s+you:\s*/i, '');
  s = s.replace(/\s*\(ass[a-z]*-agent\s+[^)]+\)\s*$/i, '');
  s = s.replace(/^["'\u201c\u201d]+|["'\u201c\u201d]+$/g, '');
  s = s.replace(/\s+/g, ' ').trim();
  return s;
}

/** Computes a canonical grouping key across Drive files, sourceMatterRefs, or normalized titles. */
export function computeIngestionKey({ driveId = '', sourceMatterRef = '', title = '', contentSha256 = '' } = {}) {
  const cleanDrive = String(driveId || '').trim();
  if (cleanDrive) return `drive:${cleanDrive}`;
  const cleanRef = String(sourceMatterRef || '').trim();
  if (cleanRef && !/^(?:KB|SIM)-SUB-\d+$/i.test(cleanRef) && !/^gmail:/i.test(cleanRef)) {
    return `ref:${cleanRef.toLowerCase()}`;
  }
  const normTitle = normalizeSubjectTitle(title);
  if (normTitle) return `title:${normTitle}`;
  return `hash:${String(contentSha256 || 'unknown').slice(0, 24)}`;
}

function classifyAnomaly({
  attempts24hCount,
  suppressedCount,
  feeders = [],
  origins = [],
  driveId = '',
  contentHashes = [],
}) {
  const flags = [];
  if (attempts24hCount >= 3 || suppressedCount >= 2) flags.push('repeat_loop');
  if (feeders.length >= 2) flags.push('multi_feeder_echo');
  if (driveId && attempts24hCount >= 3 && contentHashes.length >= 2) flags.push('hash_oscillation');
  if (flags.length === 0) return null;

  let kind = flags[0];
  let probableCause = 'Repeated identical or near-identical submissions detected in a short window.';
  let recommendedAction = 'Keep one canonical source/submission and close redundant pending copies as merged.';

  if (flags.includes('hash_oscillation')) {
    kind = 'hash_oscillation';
    probableCause = 'Drive watch export hash differs from stored source summary or Drive file timestamp is missing on published canon.';
    recommendedAction = 'Persist driveContentSha256 & driveModifiedTime on the published source and merge redundant submissions.';
  } else if (flags.includes('multi_feeder_echo')) {
    kind = 'multi_feeder_echo';
    probableCause = `Multiple agent/mailbox feeders (${feeders.join(', ')}) received and forwarded the same item.`;
    recommendedAction = 'Merge redundant copies into one canonical submission and verify cross-feeder fingerprint dedupe.';
  } else if (origins.includes('agent_engagement')) {
    probableCause = 'Connected agent re-served an item already in Company Knowledge or open review.';
    recommendedAction = 'Merge duplicate submission and confirm agent checks kb-search before serving.';
  } else if (origins.includes('drive_watch')) {
    probableCause = 'Drive watch queued an unchanged or previously rejected Drive target.';
    recommendedAction = 'Merge redundant copies; unchanged Drive hash is now suppressed automatically.';
  }

  return {
    kind,
    flags,
    severity: suppressedCount >= 5 || attempts24hCount >= 5 ? 'high' : 'medium',
    probableCause,
    recommendedAction,
  };
}

/**
 * Records an ingestion attempt (suppressed or created) in `kb_ingest_ledger` and evaluates
 * whether a generic loop or multi-feeder anomaly is active.
 */
export async function recordIngestionAttempt(
  ctx,
  {
    key = '',
    title = '',
    driveId = '',
    sourceMatterRef = '',
    originApp = '',
    feederId = '',
    submissionId = '',
    status = '',
    contentSha256 = '',
    suppressed = false,
  } = {},
) {
  const canonicalKey = key || computeIngestionKey({ driveId, sourceMatterRef, title, contentSha256 });
  const docId = `ing_${sha256(canonicalKey).slice(0, 24)}`;
  const nowMs = ctx.now ? ctx.now() : Date.now();
  const nowIso = new Date(nowMs).toISOString();

  const existing = await ctx.db.read(`kb_ingest_ledger/${docId}`).catch(() => null);
  const cutoff = nowMs - DAY_MS;
  const attempts24h = [
    ...(Array.isArray(existing?.attempts24h) ? existing.attempts24h : []).filter((ts) => {
      const ms = Date.parse(ts || '');
      return Number.isFinite(ms) && ms >= cutoff;
    }),
    nowIso,
  ].slice(-200);

  const origins = [...new Set([...(existing?.origins || []), originApp].filter(Boolean))];
  const feeders = [...new Set([...(existing?.feeders || []), feederId].filter(Boolean))];
  const contentHashes = [...new Set([...(existing?.contentHashes || []), contentSha256].filter(Boolean))].slice(-10);
  const totalAttempts = Number(existing?.totalAttempts || 0) + 1;
  const suppressedCount = Number(existing?.suppressedCount || 0) + (suppressed ? 1 : 0);
  const submissionIds = [...new Set([...(existing?.submissionIds || []), submissionId].filter(Boolean))].slice(-25);

  const diag = classifyAnomaly({
    attempts24hCount: attempts24h.length,
    suppressedCount,
    feeders,
    origins,
    driveId: driveId || existing?.driveId || '',
    contentHashes,
  });

  const ledger = {
    id: docId,
    key: canonicalKey,
    title: String(title || existing?.title || canonicalKey),
    driveId: String(driveId || existing?.driveId || ''),
    sourceMatterRef: String(sourceMatterRef || existing?.sourceMatterRef || ''),
    canonicalSubmissionId: existing?.canonicalSubmissionId || submissionId || '',
    submissionIds,
    attempts24h,
    attempts24hCount: attempts24h.length,
    totalAttempts,
    suppressedCount,
    origins,
    feeders,
    contentHashes,
    lastStatus: status || existing?.lastStatus || '',
    lastSeenAt: nowIso,
    lastAnomalyWakeAt: existing?.lastAnomalyWakeAt || '',
    anomalyKind: diag?.kind || null,
    updatedAt: nowIso,
  };

  await ctx.db.write(`kb_ingest_ledger/${docId}`, ledger).catch(() => {});

  const lastWakeMs = Date.parse(ledger.lastAnomalyWakeAt || '');
  const canWake = Boolean(diag) && (!Number.isFinite(lastWakeMs) || (nowMs - lastWakeMs) >= ANOMALY_COOLDOWN_MS);

  return {
    ledger,
    shouldWakeAnomaly: canWake,
    anomaly: diag
      ? {
        ...diag,
        key: ledger.key,
        title: ledger.title,
        driveId: ledger.driveId,
        count: ledger.attempts24hCount,
        totalAttempts: ledger.totalAttempts,
        suppressedCount: ledger.suppressedCount,
        canonicalSubmissionId: ledger.canonicalSubmissionId,
        submissionIds: ledger.submissionIds,
        origins: ledger.origins,
        feeders: ledger.feeders,
        lastSeenAt: ledger.lastSeenAt,
      }
      : null,
  };
}

/** Marks the anomaly cooldown timestamp on `kb_ingest_ledger` after waking Curator once. */
export async function markAnomalyWakeSent(ctx, ledgerId, nowMs = Date.now()) {
  if (!ledgerId) return;
  const cur = await ctx.db.read(`kb_ingest_ledger/${ledgerId}`).catch(() => null);
  if (!cur) return;
  await ctx.db.write(`kb_ingest_ledger/${ledgerId}`, {
    ...cur,
    lastAnomalyWakeAt: new Date(nowMs).toISOString(),
    updatedAt: new Date(nowMs).toISOString(),
  }).catch(() => {});
}

/**
 * Combines persisted `kb_ingest_ledger` rows and recent `kb_submissions` to surface any
 * generic repeat-ingestion or multi-feeder anomalies dynamically.
 */
export function detectSubmissionAnomalies(submissions = [], ledgerRows = [], nowMs = Date.now()) {
  const byKey = new Map();
  const cutoff = nowMs - DAY_MS;

  for (const row of ledgerRows) {
    if (!row?.key) continue;
    const recentCount = Array.isArray(row.attempts24h)
      ? row.attempts24h.filter((t) => Date.parse(t || '') >= cutoff).length
      : Number(row.attempts24hCount || 0);
    byKey.set(row.key, {
      key: row.key,
      title: row.title || row.key,
      driveId: row.driveId || '',
      count: Math.max(recentCount, Number(row.totalAttempts || 0)),
      recentCount,
      suppressedCount: Number(row.suppressedCount || 0),
      canonicalSubmissionId: row.canonicalSubmissionId || row.submissionIds?.[0] || '',
      submissionIds: [...(row.submissionIds || [])],
      origins: [...(row.origins || [])],
      feeders: [...(row.feeders || [])],
      contentHashes: [...(row.contentHashes || [])],
      lastSeenAt: row.lastSeenAt || '',
    });
  }

  for (const s of submissions) {
    const raw = s.rawPayload || {};
    const key = computeIngestionKey({
      driveId: raw.driveId,
      sourceMatterRef: s.sourceMatterRef,
      title: raw.title,
      contentSha256: s.contentSha256,
    });
    const tsMs = Date.parse(s.submittedAt || s.createdAt || '');
    const isRecent = !Number.isFinite(tsMs) || tsMs >= cutoff;
    const cur = byKey.get(key) || {
      key,
      title: raw.title || key,
      driveId: raw.driveId || '',
      count: 0,
      recentCount: 0,
      suppressedCount: 0,
      canonicalSubmissionId: s.id,
      submissionIds: [],
      origins: [],
      feeders: [],
      contentHashes: [],
      lastSeenAt: s.submittedAt || s.createdAt || '',
    };
    if (!cur.submissionIds.includes(s.id)) {
      cur.submissionIds.push(s.id);
      cur.count += 1;
      if (isRecent) cur.recentCount += 1;
    }
    cur.suppressedCount = Math.max(cur.suppressedCount, Number(s.suppressedRepeatCount || 0));
    if (s.originApp && !cur.origins.includes(s.originApp)) cur.origins.push(s.originApp);
    if (raw.feederId && !cur.feeders.includes(raw.feederId)) cur.feeders.push(raw.feederId);
    if (s.contentSha256 && !cur.contentHashes.includes(s.contentSha256)) cur.contentHashes.push(s.contentSha256);
    if (String(s.submittedAt || s.createdAt || '') > String(cur.lastSeenAt || '')) {
      cur.lastSeenAt = s.submittedAt || s.createdAt || cur.lastSeenAt;
    }
    byKey.set(key, cur);
  }

  const out = [];
  for (const entry of byKey.values()) {
    const distinctSubs = entry.submissionIds.length;
    const effectiveRecent = Math.max(entry.recentCount, distinctSubs);
    const diag = classifyAnomaly({
      attempts24hCount: effectiveRecent,
      suppressedCount: entry.suppressedCount,
      feeders: entry.feeders,
      origins: entry.origins,
      driveId: entry.driveId,
      contentHashes: entry.contentHashes,
    }) || (distinctSubs >= 2 ? {
      kind: 'repeat_loop',
      flags: ['duplicate_submissions'],
      severity: distinctSubs >= 4 ? 'high' : 'medium',
      probableCause: `${distinctSubs} matching submissions queued for the same document/title.`,
      recommendedAction: 'Keep the canonical submission and close redundant copies as merged.',
    } : null);

    if (!diag) continue;
    out.push({
      ...diag,
      key: entry.key,
      title: entry.title,
      driveId: entry.driveId,
      count: Math.max(entry.count, distinctSubs),
      suppressedCount: entry.suppressedCount,
      canonicalSubmissionId: entry.canonicalSubmissionId || entry.submissionIds[0] || '',
      submissionIds: entry.submissionIds,
      origins: entry.origins,
      feeders: entry.feeders,
      lastSeenAt: entry.lastSeenAt,
    });
  }

  return out.sort((a, b) => (b.count + b.suppressedCount) - (a.count + a.suppressedCount));
}
