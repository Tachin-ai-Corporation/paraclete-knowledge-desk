// lib/kb/sync.mjs: Deterministic 15-minute Drive, Email Inbox Feeder, & Freshness reconciliation loop.
// Reads watched Drive folders/docs + Workspace mailboxes read-only via DWD and wakes `knowledge-curator`
// ONLY when new/changed files or emails appear or a source crosses its category freshnessDays SLA.

import {
  evaluateSourceFreshness,
  inferKnowledgeLayer,
  listCompanySources,
  sha256,
} from '../desk-core/company-knowledge.mjs';
import { createSubmission } from './submissions.mjs';
import { recordIngestionAttempt } from './anomalies.mjs';
import { listChases, upsertChase } from './chases.mjs';
import { syncAllInboxFeeders } from './inbox-sync.mjs';
import { reconcileAutoEngagements } from './engagements.mjs';
import { syncVantaConnector } from './vanta-sync.mjs';
import { wakeParacleteAgent } from '../desk-core/paraclete-wake.mjs';

const FOLDER_MIME = 'application/vnd.google-apps.folder';

export async function reconcileWatchedSources(ctx, { actor = { type: 'system', email: 'cron@knowledge-desk', role: 'admin' }, mailboxOverride = '' } = {}) {
  const wsDoc = await ctx.defaultDb.read('config/workspace_account').catch(() => null);
  const mailbox = mailboxOverride || wsDoc?.account || '';
  const sources = await listCompanySources(ctx);
  const nowMs = ctx.now();

  const summary = {
    checkedSources: sources.length,
    driveSkippedNoMailbox: !mailbox,
    newFilesQueued: 0,
    changedFilesQueued: 0,
    deduplicatedDriveFiles: 0,
    staleChasesOpened: 0,
    inboxEmailsQueued: 0,
    inboxFeedersChecked: 0,
    engagementsCollected: 0,
    engagementsDue: 0,
    orphanedSubmissionsRewoken: 0,
    submissions: [],
    errors: [],
  };

  // 1. Freshness check (works deterministically even before Drive/Gmail polling runs)
  try {
    const { chases: openChases } = await listChases(ctx, { status: 'pending_reply', limit: 200 });
    const chasedSourceIds = new Set(openChases.map((c) => c.sourceId));

    for (const src of sources) {
      if (src.kind === 'drive_folder') continue;
      const fresh = evaluateSourceFreshness(src, nowMs);
      if (fresh.isStale && !chasedSourceIds.has(src.id)) {
        const chaseRes = await upsertChase(ctx, {
          sourceId: src.id,
          sourceTitle: src.title,
          ownerEmail: src.ownerEmail || 'kb-owner@example.com',
          channel: 'gchat',
          status: 'pending_reply',
          note: `Source crossed freshnessDays=${fresh.freshnessDays} (ageDays=${fresh.ageDays}).`,
          isSimulation: Boolean(src.isSimulation),
        }, actor);
        chasedSourceIds.add(src.id);
        summary.staleChasesOpened += 1;

        const subRes = await createSubmission(ctx, {
          kind: 'owner_reply',
          originApp: 'drive_watch',
          sourceMatterRef: `stale:${src.id}`,
          isSimulation: Boolean(src.isSimulation),
          rawPayload: {
            title: `Stale Source Audit: ${src.title} (${fresh.ageDays}d > ${fresh.freshnessDays}d)`,
            category: src.category,
            knowledgeLayer: src.knowledgeLayer || 'core',
            driveId: src.driveId || '',
            ownerEmail: src.ownerEmail || '',
            contentPreview: `Source ${src.id} (${src.title}) is stale (${fresh.ageDays} days old vs freshnessDays=${fresh.freshnessDays}). Chase ${chaseRes.chase.id} opened for owner ${src.ownerEmail || 'unassigned'}.`,
          },
        }, actor);
        summary.submissions.push(subRes.submission.id);
      }
    }
  } catch (err) {
    summary.errors.push({ step: 'freshness', error: err.message });
  }

  // 2. Sync Curator & cross-agent Gmail inbox feeders (+ attachments)
  try {
    const inboxRes = await syncAllInboxFeeders(ctx, { actor });
    summary.inboxFeedersChecked = inboxRes.checkedFeeders;
    summary.inboxEmailsQueued = inboxRes.ingestedCount;
    summary.submissions.push(...inboxRes.submissions);
    if (inboxRes.errors?.length) summary.errors.push(...inboxRes.errors);
  } catch (err) {
    summary.errors.push({ step: 'inbox_feeders', error: err.message });
  }

  // 2b. Collect spoke thread replies & wake Bob if connected agents are due for check-in
  try {
    const engRes = await reconcileAutoEngagements(ctx, actor);
    summary.engagementsCollected = engRes.collectedCount || 0;
    summary.engagementsDue = engRes.dueCount || 0;
    if (engRes.errors?.length) summary.errors.push(...engRes.errors);
  } catch (err) {
    summary.errors.push({ step: 'engagements', error: err.message });
  }

  // 2c. Recover orphaned `pending_agent` / `agent_triaging` submissions older than 45m
  try {
    const subs = await ctx.db.listCollection('kb_submissions', { pageSize: 200 }).catch(() => []);
    const STALE_ORPHAN_MS = 45 * 60_000;
    const RECOVERY_COOLDOWN_MS = 60 * 60_000;
    const nowIso = new Date(nowMs).toISOString();
    const orphans = subs.filter((s) => {
      if (s.isSimulation) return false;
      if (s.status !== 'pending_agent' && s.status !== 'agent_triaging') return false;
      const ageMs = nowMs - (Date.parse(s.updatedAt || s.createdAt || '') || nowMs);
      if (ageMs <= STALE_ORPHAN_MS) return false;
      const sinceRecoveryMs = s.lastRecoveryWakeAt ? (nowMs - Date.parse(s.lastRecoveryWakeAt)) : Infinity;
      return sinceRecoveryMs > RECOVERY_COOLDOWN_MS;
    });
    if (orphans.length > 0) {
      await Promise.all(orphans.map((s) => ctx.db.write(`kb_submissions/${s.id}`, { ...s, lastRecoveryWakeAt: nowIso }).catch(() => {})));
      const listSummary = orphans.slice(0, 12).map((s) => `- ${s.submissionNumber || s.id} (${s.id}): "${s.rawPayload?.title || s.id}"`).join('\n');
      await wakeParacleteAgent(ctx, {
        eventKey: `orphan_recovery_${Math.floor(nowMs / RECOVERY_COOLDOWN_MS)}`,
        title: `Recover ${orphans.length} stranded Inbox submission(s)`,
        entityId: orphans[0].id,
        entityNumber: orphans[0].submissionNumber || '',
        portalPath: '/inbox',
        summaryLine: `${orphans.length} pending_agent/agent_triaging submission(s) untouched > 45m`,
        instruction: `These Knowledge Desk submissions remain open without a staged review card. Inspect each one and transition every single one out of pending_agent (stage publish_* or reject_submission with --recommended-option opt_reject via kb-desk-stage create):\n${listSummary}`,
        meta: {
          recovery: true,
          orphan_count: orphans.length,
          submission_ids: orphans.map((s) => s.id),
        },
      }).catch((err) => { summary.errors.push({ step: 'orphan_wake', error: err.message }); });
      summary.orphanedSubmissionsRewoken = orphans.length;
    }
  } catch (err) {
    summary.errors.push({ step: 'orphan_recovery', error: err.message });
  }

  // 2d. Sync external connectors (Vanta) if connected and due
  try {
    summary.vantaSync = await syncVantaConnector(ctx, { force: false, actor });
  } catch (err) {
    summary.vantaSync = { ok: false, error: err.message };
    summary.errors.push({ step: 'vanta_sync', error: err.message });
  }

  if (!mailbox || !ctx.workspace?.getDriveFileMeta) {
    if (summary.errors.length > 0) {
      console.warn('[knowledge-desk] reconcile completed with errors:', JSON.stringify(summary.errors));
    }
    return summary;
  }

  // 3. Read-only Drive change detection on watched folders & files
  const byDriveId = new Map(sources.filter((s) => s.driveId).map((s) => [s.driveId, s]));
  const folders = sources.filter((s) => s.kind === 'drive_folder' && s.driveId);
  const filesToCheck = [];

  for (const folder of folders) {
    try {
      const children = await ctx.workspace.listDriveFolder(mailbox, folder.driveId);
      for (const child of children) {
        if (child.mimeType === FOLDER_MIME) {
          const grandChildren = await ctx.workspace.listDriveFolder(mailbox, child.id);
          for (const gc of grandChildren) {
            if (gc.mimeType !== FOLDER_MIME) {
              filesToCheck.push({ meta: gc, parentFolderId: child.id, defaultCategory: folder.category, defaultLayer: folder.knowledgeLayer || 'core' });
            }
          }
        } else {
          filesToCheck.push({ meta: child, parentFolderId: folder.driveId, defaultCategory: folder.category, defaultLayer: folder.knowledgeLayer || 'core' });
        }
      }
    } catch (err) {
      summary.errors.push({ sourceId: folder.id, driveId: folder.driveId, error: err.message });
    }
  }

  for (const src of sources) {
    if (src.kind !== 'drive_folder' && src.driveId && !src.parentFolderId) {
      try {
        const meta = await ctx.workspace.getDriveFileMeta(mailbox, src.driveId);
        filesToCheck.push({ meta, parentFolderId: '', defaultCategory: src.category, defaultLayer: src.knowledgeLayer || 'core' });
      } catch (err) {
        summary.errors.push({ sourceId: src.id, driveId: src.driveId, error: err.message });
      }
    }
  }

  const existingSubs = filesToCheck.length
    ? await ctx.db.listCollection('kb_submissions', { pageSize: 250 }).catch(() => [])
    : [];

  for (const item of filesToCheck) {
    try {
      const meta = item.meta;
      const existing = byDriveId.get(meta.id);
      if (existing && existing.driveModifiedTime && existing.driveModifiedTime === meta.modifiedTime) {
        continue;
      }
      const exported = await ctx.workspace.exportDriveFileText(mailbox, meta);
      if (!exported) continue;
      const normalized = String(exported.text || '').replace(/\r\n/g, '\n').trim();
      const newHash = sha256(normalized);
      const screenHash = sha256([meta.name, normalized].filter(Boolean).join('\n'));
      if (existing && (existing.sha256 === newHash || existing.driveContentSha256 === newHash)) continue;

      const matchedSub = existingSubs.find((s) => (
        s.contentSha256 === screenHash
        || s.contentSha256 === newHash
        || (s.rawPayload?.driveId === meta.id && (
          s.rawPayload?.driveContentSha256 === newHash
          || (meta.modifiedTime && s.rawPayload?.driveModifiedTime === meta.modifiedTime)
          || ['pending_agent', 'agent_triaging', 'needs_curator_review'].includes(s.status)
        ))
      ));
      if (matchedSub) {
        if (['pending_agent', 'agent_triaging', 'needs_curator_review'].includes(matchedSub.status)) {
          await recordIngestionAttempt(ctx, {
            title: meta.name,
            driveId: meta.id,
            sourceMatterRef: `drive:${meta.id}`,
            originApp: 'drive_watch',
            submissionId: matchedSub.id,
            status: matchedSub.status,
            contentSha256: newHash,
            suppressed: true,
          });
        }
        summary.deduplicatedDriveFiles += 1;
        continue;
      }

      const subRes = await createSubmission(ctx, {
        kind: exported.qaRows?.length ? 'qa_sheet' : 'source_doc',
        originApp: 'drive_watch',
        sourceMatterRef: `drive:${meta.id}`,
        suppressIfDuplicate: true,
        isSimulation: Boolean(existing?.isSimulation),
        rawPayload: {
          title: meta.name,
          category: existing?.category || item.defaultCategory || 'general',
          knowledgeLayer: existing?.knowledgeLayer || item.defaultLayer || inferKnowledgeLayer({ title: meta.name, originApp: 'drive_watch' }),
          driveId: meta.id,
          driveModifiedTime: meta.modifiedTime || '',
          driveContentSha256: newHash,
          webViewLink: meta.webViewLink || '',
          ownerEmail: meta.owners?.[0]?.emailAddress || existing?.ownerEmail || '',
          contentPreview: normalized,
          previousSha256: existing?.driveContentSha256 || existing?.sha256 || '',
          previousContent: existing?.chunks?.map((c) => c.text).join('\n') || '',
        },
      }, actor);

      if (subRes.deduplicated) {
        summary.deduplicatedDriveFiles += 1;
      } else {
        summary.submissions.push(subRes.submission.id);
        if (existing) summary.changedFilesQueued += 1;
        else summary.newFilesQueued += 1;
      }
    } catch (err) {
      summary.errors.push({ driveId: item.meta?.id, error: err.message });
    }
  }

  if (summary.errors.length > 0) {
    console.warn('[knowledge-desk] reconcile completed with errors:', JSON.stringify(summary.errors));
  }
  return summary;
}
