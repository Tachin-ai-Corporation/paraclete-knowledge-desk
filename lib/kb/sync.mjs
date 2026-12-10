// lib/kb/sync.mjs: Deterministic 15-minute Drive & Freshness reconciliation loop.
// Reads watched Drive folders/docs read-only via DWD and wakes `knowledge-curator` ONLY when
// a new file appears, a source's SHA-256 hash/modifiedTime changed, or a source passed freshnessDays.

import { evaluateSourceFreshness, listCompanySources, sha256, sourceIdFromDriveId } from '../desk-core/company-knowledge.mjs';
import { createSubmission } from './submissions.mjs';
import { listChases, upsertChase } from './chases.mjs';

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
    staleChasesOpened: 0,
    submissions: [],
    errors: [],
  };

  const { chases: openChases } = await listChases(ctx, { status: 'pending_reply', limit: 200 });
  const chasedSourceIds = new Set(openChases.map((c) => c.sourceId));

  // 1. Freshness check (works deterministically even before Drive DWD polling runs)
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
          driveId: src.driveId || '',
          ownerEmail: src.ownerEmail || '',
          contentPreview: `Source ${src.id} (${src.title}) is stale (${fresh.ageDays} days old vs freshnessDays=${fresh.freshnessDays}). Chase ${chaseRes.chase.id} opened for owner ${src.ownerEmail || 'unassigned'}.`,
        },
      }, actor);
      summary.submissions.push(subRes.submission.id);
    }
  }

  if (!mailbox || !ctx.workspace?.getDriveFileMeta) {
    return summary;
  }

  // 2. Read-only Drive change detection on watched folders & files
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
            if (gc.mimeType !== FOLDER_MIME) filesToCheck.push({ meta: gc, parentFolderId: child.id, defaultCategory: folder.category });
          }
        } else {
          filesToCheck.push({ meta: child, parentFolderId: folder.driveId, defaultCategory: folder.category });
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
        filesToCheck.push({ meta, parentFolderId: '', defaultCategory: src.category });
      } catch (err) {
        summary.errors.push({ sourceId: src.id, driveId: src.driveId, error: err.message });
      }
    }
  }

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
      if (existing && existing.sha256 === newHash) continue;

      const subRes = await createSubmission(ctx, {
        kind: 'source_doc',
        originApp: 'drive_watch',
        sourceMatterRef: `drive:${meta.id}`,
        isSimulation: Boolean(existing?.isSimulation),
        rawPayload: {
          title: meta.name,
          category: existing?.category || item.defaultCategory || 'general',
          driveId: meta.id,
          webViewLink: meta.webViewLink || '',
          ownerEmail: meta.owners?.[0]?.emailAddress || existing?.ownerEmail || '',
          contentPreview: normalized,
          previousSha256: existing?.sha256 || '',
          previousContent: existing?.chunks?.map((c) => c.text).join('\n') || '',
        },
      }, actor);

      summary.submissions.push(subRes.submission.id);
      if (existing) summary.changedFilesQueued += 1;
      else summary.newFilesQueued += 1;
    } catch (err) {
      summary.errors.push({ driveId: item.meta?.id, error: err.message });
    }
  }

  return summary;
}
