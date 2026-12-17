import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeTestCtx } from './fake-db.mjs';
import { sha256, upsertCompanySource } from '../lib/desk-core/company-knowledge.mjs';
import { upsertFeeder } from '../lib/kb/feeders.mjs';
import { syncAllInboxFeeders } from '../lib/kb/inbox-sync.mjs';
import { reconcileWatchedSources } from '../lib/kb/sync.mjs';
import { decideReview, stageReview } from '../lib/kb/reviews.mjs';
import { createSubmission, getSubmission, listSubmissions, updateSubmission } from '../lib/kb/submissions.mjs';
import { detectSubmissionAnomalies } from '../lib/kb/anomalies.mjs';
import { buildEngagementPrompt, listDueEngagementFeeders } from '../lib/kb/engagements.mjs';

const adminActor = { type: 'human', email: 'admin@example.com', role: 'admin' };
const agentActor = { type: 'agent', email: 'curator@example.com', role: 'agent' };

test('drive_watch suppresses repeat 15-min queuing on unchanged Drive export hashes and persists driveContentSha256 on approval', async () => {
  const ctx = makeTestCtx();
  await ctx.defaultDb.write('config/workspace_account', { account: 'curator@example.com' });

  // Publish a folder watch + a summary-rewritten Drive sheet whose content hash differs from raw CSV
  await upsertCompanySource(ctx, {
    id: 'src_folder_sec',
    kind: 'drive_folder',
    title: 'Security Policies Folder',
    driveId: 'fld_sec_1',
    category: 'security',
    knowledgeLayer: 'core',
  });

  const csvBody = 'Type,Serial Number,User\nThinkpad,SN-001,alice@example.com\nMac,SN-002,bob@example.com';
  const sheetMeta = {
    id: 'sheet_laptops',
    name: 'Laptop Inventory',
    mimeType: 'application/vnd.google-apps.spreadsheet',
    modifiedTime: '2026-12-10T10:00:00Z',
    webViewLink: 'https://docs.google.com/spreadsheets/d/sheet_laptops/edit',
  };

  ctx.workspace = {
    listDriveFolder: async () => [sheetMeta],
    getDriveFileMeta: async () => sheetMeta,
    exportDriveFileText: async () => ({ kind: 'drive_sheet', text: csvBody, qaRows: [] }),
  };

  // Run 1: queues sheet_laptops once
  const r1 = await reconcileWatchedSources(ctx);
  assert.equal(r1.newFilesQueued, 1);
  assert.equal(r1.submissions.length, 1);
  const subId = r1.submissions[0];

  // Run 2 (15 min later, still pending_agent): suppressed by open-submission + hash guard
  const r2 = await reconcileWatchedSources(ctx);
  assert.equal(r2.newFilesQueued, 0);
  assert.equal(r2.deduplicatedDriveFiles, 1);
  assert.equal(r2.submissions.length, 0);

  // Publish via review with a summarized body (sha256 of summary != sha256(csvBody))
  const { review } = await stageReview(ctx, {
    submissionId: subId,
    actionType: 'publish_pulse_update',
    title: 'Laptop Inventory',
    sanitizedProposal: {
      title: 'Laptop Inventory',
      category: 'security',
      knowledgeLayer: 'pulse',
      driveId: 'sheet_laptops',
      content: 'Concise curated summary of 29 company laptops.',
    },
  }, agentActor);
  const dec = await decideReview(ctx, review.id, { optionId: 'opt_approve_pulse' }, adminActor);
  assert.ok(dec.source.driveContentSha256);
  assert.equal(dec.source.driveModifiedTime, '2026-12-10T10:00:00Z');

  // Run 3 after publish (even though published sha256 is summary hash): zero re-ingestion!
  const r3 = await reconcileWatchedSources(ctx);
  assert.equal(r3.changedFilesQueued, 0);
  assert.equal(r3.newFilesQueued, 0);

  const allSubs = await ctx.db.listCollection('kb_submissions');
  assert.equal(allSubs.length, 1);
});

test('rejected Drive submission is not re-ingested on repeat sync unless content changes', async () => {
  const ctx = makeTestCtx();
  await ctx.defaultDb.write('config/workspace_account', { account: 'curator@example.com' });
  await upsertCompanySource(ctx, {
    id: 'src_folder_ops',
    kind: 'drive_folder',
    title: 'Ops Folder',
    driveId: 'fld_ops',
    category: 'operations',
  });
  const docMeta = {
    id: 'doc_noise',
    name: 'Random Draft Notes',
    mimeType: 'application/vnd.google-apps.document',
    modifiedTime: '2026-12-10T09:00:00Z',
  };
  let body = 'Draft text v1';
  ctx.workspace = {
    listDriveFolder: async () => [docMeta],
    getDriveFileMeta: async () => docMeta,
    exportDriveFileText: async () => ({ kind: 'drive_doc', text: body }),
  };

  const first = await reconcileWatchedSources(ctx);
  assert.equal(first.newFilesQueued, 1);
  await updateSubmission(ctx, first.submissions[0], { status: 'rejected', reason: 'Not reusable' }, adminActor);

  // Same content stays rejected & suppressed without adding repeat-loop anomaly ledger attempts
  const second = await reconcileWatchedSources(ctx);
  assert.equal(second.newFilesQueued, 0);
  assert.equal(second.deduplicatedDriveFiles, 1);
  assert.equal((await ctx.db.listCollection('kb_submissions')).length, 1);
  const ledgerRows = await ctx.db.listCollection('kb_ingest_ledger');
  assert.equal(ledgerRows.length, 1);
  assert.equal(ledgerRows[0].suppressedCount, 0);
});

test('cross-mailbox Google Drive shares with different Message-IDs deduplicate cleanly and trigger generic anomaly detection', async () => {
  const ctx = makeTestCtx();
  await upsertFeeder(ctx, { id: 'f_m1', kind: 'agent_mailbox', name: 'Agent One', mailbox: 'one@example.com', agentName: 'One', defaultLayer: 'pulse', defaultCategory: 'operations' });
  await upsertFeeder(ctx, { id: 'f_m2', kind: 'agent_mailbox', name: 'Agent Two', mailbox: 'two@example.com', agentName: 'Two', defaultLayer: 'pulse', defaultCategory: 'customer' });

  ctx.workspace = {
    listGmailMessages: async (mailbox) => [{ id: mailbox === 'one@example.com' ? 'm_one' : 'm_two' }],
    getGmailMessage: async (mailbox, id) => ({
      id,
      messageId: `<unique-${mailbox}@example.com>`,
      subject: 'Spreadsheet shared with you: "Laptop Inventory"',
      from: 'drive-shares-noreply@example.com',
      replyTo: 'ciso@example.com',
      textBody: 'Open sheet: https://docs.google.com/spreadsheets/d/10aaN3AYxDcEVahRQD5fuMYMHkqX1/edit?usp=sharing',
      htmlBody: '',
      attachments: [],
    }),
  };

  const synced = await syncAllInboxFeeders(ctx);
  assert.equal(synced.ingestedCount, 1);
  assert.equal(synced.deduplicatedCount, 1);

  // Repeated automated submissions for any other doc trigger generic loop suppression + consolidated anomaly wakeup
  for (let i = 0; i < 4; i += 1) {
    await createSubmission(ctx, {
      kind: 'source_doc',
      originApp: 'drive_watch',
      feederId: i % 2 === 0 ? 'f_m1' : 'f_m2',
      sourceMatterRef: 'drive:drv_repeat_42',
      rawPayload: {
        title: 'Vendor Matrix',
        driveId: 'drv_repeat_42',
        driveContentSha256: 'hash_v1',
        contentPreview: 'Shared vendor matrix snapshot.',
      },
    }, agentActor);
  }

  const subs = await listSubmissions(ctx, { limit: 50 });
  assert.equal(subs.submissions.filter((s) => s.rawPayload?.driveId === 'drv_repeat_42').length, 1);
  assert.ok(subs.ingestionAnomalies.length >= 1);
  const loop = subs.ingestionAnomalies.find((a) => a.driveId === 'drv_repeat_42');
  assert.ok(loop);
  assert.equal(loop.suppressedCount, 3);

  const subDetail = await getSubmission(ctx, loop.canonicalSubmissionId);
  assert.equal(subDetail.ingestionAnomaly?.driveId, 'drv_repeat_42');

  // Direct multi-row anomaly detection catches historical duplicates even before suppression existed
  const syntheticRows = [
    { id: 's1', submissionNumber: 'KB-SUB-1', originApp: 'agent_feeder', contentSha256: 'h1', rawPayload: { title: 'Quarterly Budget', feederId: 'f_a' } },
    { id: 's2', submissionNumber: 'KB-SUB-2', originApp: 'agent_feeder', contentSha256: 'h2', rawPayload: { title: 'Quarterly Budget', feederId: 'f_b' } },
    { id: 's3', submissionNumber: 'KB-SUB-3', originApp: 'drive_watch', contentSha256: 'h3', rawPayload: { title: 'Quarterly Budget' } },
  ];
  const anomalies = detectSubmissionAnomalies(syntheticRows, []);
  assert.equal(anomalies[0].kind, 'multi_feeder_echo');
  assert.ok(anomalies[0].flags.includes('repeat_loop'));
  assert.equal(anomalies[0].submissionIds.length, 3);
});

test('engagements exclude vanta_connector and list known Company Knowledge titles in prompts', async () => {
  const ctx = makeTestCtx();
  await ctx.db.write('kb_feeders/feeder_vanta', { id: 'feeder_vanta', kind: 'vanta_connector', name: 'Vanta', enabled: true, autoEngage: true });
  await upsertFeeder(ctx, { id: 'f_legal', kind: 'agent_mailbox', name: 'Legal', mailbox: 'legal@example.com', defaultCategory: 'legal' });

  const due = await listDueEngagementFeeders(ctx);
  assert.equal(due.dueCount, 1);
  assert.equal(due.dueFeeders[0].id, 'f_legal');

  const prompt = buildEngagementPrompt({
    curatorName: 'Bob',
    feeder: due.dueFeeders[0],
    engagementId: 'eng_1',
    knownTitles: ['Laptop Inventory (sheet_1)'],
  });
  assert.match(prompt, /Already in Company Knowledge.*Laptop Inventory/);
});

test('pre-v0.2.7 closed Drive submission with empty driveContentSha256 is skipped silently without anomaly increment or wake', async () => {
  const ctx = makeTestCtx();
  await ctx.defaultDb.write('config/workspace_account', { account: 'curator@example.com' });
  await ctx.defaultDb.write('config/settings', { agent_url: 'http://127.0.0.1:18789', intake_token: 'tok' });
  await upsertCompanySource(ctx, {
    id: 'src_folder_it',
    kind: 'drive_folder',
    title: 'IT Assets',
    driveId: 'fld_it',
    category: 'operations',
  });

  const csvBody = 'Type,Serial Number,User\nThinkpad,SN-001,user@example.com';
  const legacyScreenHash = sha256(['Laptop Inventory', csvBody].join('\n'));
  await ctx.db.write('kb_submissions/sub_legacy_rejected', {
    id: 'sub_legacy_rejected',
    submissionNumber: 'KB-SUB-900',
    kind: 'source_doc',
    originApp: 'drive_watch',
    status: 'rejected',
    contentSha256: legacyScreenHash,
    rawPayload: {
      title: 'Laptop Inventory',
      driveId: 'sheet_legacy',
      driveModifiedTime: '2026-12-01T00:00:00Z',
      driveContentSha256: '',
    },
    createdAt: '2026-12-10T00:00:00Z',
    updatedAt: '2026-12-10T01:00:00Z',
  });

  let wakeCalls = 0;
  ctx.fetch = async () => {
    wakeCalls += 1;
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };

  ctx.workspace = {
    listDriveFolder: async () => [{
      id: 'sheet_legacy',
      name: 'Laptop Inventory',
      mimeType: 'application/vnd.google-apps.spreadsheet',
      modifiedTime: '2026-12-14T12:00:00Z',
    }],
    getDriveFileMeta: async () => ({}),
    exportDriveFileText: async () => ({ kind: 'drive_sheet', text: csvBody, qaRows: [] }),
  };

  const res = await reconcileWatchedSources(ctx);
  assert.equal(res.deduplicatedDriveFiles, 1);
  assert.equal(res.newFilesQueued, 0);
  assert.equal(wakeCalls, 0);
  assert.equal((await ctx.db.listCollection('kb_ingest_ledger')).length, 0);
});
