// lib/kb/inbox-sync.mjs: Reads Curator & connected Paraclete Agent Workspace mailboxes read-only
// via DWD Gmail, extracts body + PDF/DOCX/XLSX/PPTX/CSV/EML attachments, filters automated &
// calendar-invite noise, extracts Drive-share targets, deduplicates cross-mailbox broadcasts,
// archives attachments in GCS, and wakes the Curator in a consolidated batch.

import { createHash } from 'node:crypto';
import { abstractDocument, inferKnowledgeLayer, listCompanySources, normalizeCategory, normalizeLayer } from '../desk-core/company-knowledge.mjs';
import { wakeParacleteAgent } from '../desk-core/paraclete-wake.mjs';
import { normalizeSubjectTitle } from './anomalies.mjs';
import { extractDocumentFromBuffer } from './extract.mjs';
import { listFeeders } from './feeders.mjs';
import { createSubmission } from './submissions.mjs';

const AUTOMATED_SENDER = /^(mailer-daemon|postmaster|noreply|no-reply|donotreply|do-not-reply|auto-confirm|calendar-notification|bounces?)@/i;
const DRIVE_SHARE_SENDER = /^(?:drive-shares-dm-noreply|drive-shares-noreply|docs-shares-dm-noreply)@/i;
const DRIVE_SHARE_SUBJECT = /^(?:folder|document|spreadsheet|presentation|file|item)\s+shared\s+with\s+you:|added\s+to\s+the\s+shared\s+drive\b/i;
const CALENDAR_SUBJECT = /^(?:invitation|updated invitation|canceled event|cancelled event|accepted|declined|tentative):/i;

export function extractEmailAddr(headerVal) {
  const s = String(headerVal || '').trim();
  const m = /<([^<>\s]+@[^<>\s]+)>/.exec(s) || /([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/.exec(s);
  return m ? m[1].toLowerCase() : '';
}

export function extractDriveLinks(textOrHtml) {
  const raw = String(textOrHtml || '');
  if (!raw) return [];
  const matches = [];
  const seenIds = new Set();
  const patterns = [
    /https:\/\/docs\.google\.com\/(document|spreadsheets|presentation|forms)\/d\/([A-Za-z0-9_-]{10,128})(?:[^\s"'<>)]*)/gi,
    /https:\/\/drive\.google\.com\/(?:drive\/(?:u\/\d+\/)?folders\/|file\/d\/|open\?id=)([A-Za-z0-9_-]{10,128})(?:[^\s"'<>)]*)/gi,
  ];
  for (const docMatch of raw.matchAll(patterns[0])) {
    const driveId = docMatch[2];
    if (!driveId || seenIds.has(driveId)) continue;
    seenIds.add(driveId);
    matches.push({ driveId, webViewLink: docMatch[0], kind: `drive_${docMatch[1].toLowerCase()}` });
  }
  for (const drvMatch of raw.matchAll(patterns[1])) {
    const driveId = drvMatch[1];
    if (!driveId || seenIds.has(driveId)) continue;
    seenIds.add(driveId);
    matches.push({ driveId, webViewLink: drvMatch[0], kind: drvMatch[0].includes('/folders/') ? 'drive_folder' : 'drive_file' });
  }
  return matches;
}

export function classifyAutomatedEmail(msg, mailbox, driveLinks = []) {
  const auto = String(msg?.autoSubmitted || '').toLowerCase();
  const prec = String(msg?.precedence || '').toLowerCase();
  const fromAddr = extractEmailAddr(msg?.from);
  const replyAddr = extractEmailAddr(msg?.replyTo || msg?.xOriginalSender);
  const subject = String(msg?.subject || '').trim();
  const attachments = Array.isArray(msg?.attachments) ? msg.attachments : [];

  const isDriveShare = driveLinks.length > 0 && (DRIVE_SHARE_SENDER.test(fromAddr) || DRIVE_SHARE_SUBJECT.test(subject));
  if (isDriveShare) return { skip: false, isDriveShare: true, fromAddr, replyAddr };

  if (auto && auto !== 'no') return { skip: true, reason: 'auto_submitted' };
  if (/^(bulk|junk|auto_reply)$/.test(prec)) return { skip: true, reason: 'precedence_bulk' };

  if (/^calendar-notification@/i.test(fromAddr) || (
    CALENDAR_SUBJECT.test(subject)
    && attachments.some((a) => /\.ics$/i.test(a.filename || '') || /calendar/i.test(a.mimeType || ''))
    && driveLinks.length === 0
  )) {
    return { skip: true, reason: 'calendar_invite' };
  }

  const senders = [fromAddr, replyAddr].filter(Boolean);
  if (senders.length === 0) return { skip: true, reason: 'missing_sender' };
  for (const s of senders) {
    if (mailbox && s === mailbox.toLowerCase()) return { skip: true, reason: 'self_sent' };
    if (AUTOMATED_SENDER.test(s) || /[._-]noreply@/i.test(s)) return { skip: true, reason: 'automated_sender' };
  }
  return { skip: false, isDriveShare: false, fromAddr, replyAddr };
}

export function buildEmailContentFingerprint({ messageId = '', subject = '', fromAddr = '', bodyText = '', driveIds = [], isDriveShare = false } = {}) {
  const cleanDriveIds = [...new Set((Array.isArray(driveIds) ? driveIds : []).filter(Boolean))].sort();
  if (cleanDriveIds.length > 0 && (isDriveShare || DRIVE_SHARE_SUBJECT.test(String(subject || '').trim()))) {
    const normTitle = normalizeSubjectTitle(subject);
    return createHash('sha256').update(`drive_share:${cleanDriveIds.join(',')}|${normTitle}`, 'utf8').digest('hex').slice(0, 24);
  }
  const cleanMsgId = String(messageId || '').trim().toLowerCase();
  const normBody = String(bodyText || '').slice(0, 4000).replace(/\s+/g, ' ').trim();
  const basis = cleanMsgId
    ? `msgid:${cleanMsgId}`
    : `content:${String(subject || '').trim().toLowerCase()}|${fromAddr.toLowerCase()}|${normBody}`;
  return createHash('sha256').update(basis, 'utf8').digest('hex').slice(0, 24);
}

export async function syncAllInboxFeeders(ctx, { feederId = '', maxResults = 15, actor = { type: 'system', email: 'cron@knowledge-desk', role: 'admin' } } = {}) {
  const feeders = (await listFeeders(ctx)).filter(
    (f) => f.enabled !== false && (f.kind === 'curator_mailbox' || f.kind === 'agent_mailbox') && f.mailbox,
  );
  const targets = feederId ? feeders.filter((f) => f.id === feederId) : feeders;

  const summary = {
    checkedFeeders: targets.length,
    scannedMessages: 0,
    ingestedCount: 0,
    skippedCount: 0,
    deduplicatedCount: 0,
    attachmentsExtracted: 0,
    submissions: [],
    errors: [],
    wake: { skipped: true },
  };

  if (!ctx.workspace?.listGmailMessages) {
    return summary;
  }

  const [sources] = await Promise.all([
    listCompanySources(ctx).catch(() => []),
  ]);
  const publishedDriveIds = new Set(
    sources.filter((s) => s.driveId && s.kind !== 'drive_folder' && !s.isStale).map((s) => s.driveId),
  );
  const createdSubmissions = [];

  for (const feeder of targets) {
    const nowIso = new Date(ctx.now()).toISOString();
    let feederIngested = 0;
    try {
      const stubs = await ctx.workspace.listGmailMessages(feeder.mailbox, {
        q: feeder.queryFilter || '-in:drafts -in:sent',
        maxResults,
      });

      for (const stub of stubs) {
        summary.scannedMessages += 1;
        const dedupeId = `${feeder.id}_${stub.id}`;
        const seen = await ctx.db.read(`kb_email_dedupe/${dedupeId}`).catch(() => null);
        if (seen) continue;

        const msg = await ctx.workspace.getGmailMessage(feeder.mailbox, stub.id);
        let baseBody = String(msg.textBody || '').trim();
        if (!baseBody && msg.htmlBody) {
          const htmlParsed = await extractDocumentFromBuffer({
            filename: 'email-body.html',
            mimeType: 'text/html',
            buffer: Buffer.from(msg.htmlBody, 'utf8'),
          });
          baseBody = htmlParsed.text;
        }

        const driveLinks = extractDriveLinks(`${msg.textBody || ''}\n${msg.htmlBody || ''}\n${baseBody}`);
        const autoClass = classifyAutomatedEmail(msg, feeder.mailbox, driveLinks);
        if (autoClass.skip) {
          summary.skippedCount += 1;
          await ctx.db.write(`kb_email_dedupe/${dedupeId}`, { id: dedupeId, skipped: true, reason: autoClass.reason, at: nowIso });
          continue;
        }

        const senderEmail = autoClass.replyAddr || autoClass.fromAddr;
        const primaryDrive = driveLinks[0] || null;
        if (autoClass.isDriveShare && primaryDrive?.driveId && publishedDriveIds.has(primaryDrive.driveId)) {
          summary.deduplicatedCount += 1;
          await ctx.db.write(`kb_email_dedupe/${dedupeId}`, {
            id: dedupeId,
            skipped: true,
            reason: 'already_published_drive_source',
            driveId: primaryDrive.driveId,
            at: nowIso,
          });
          continue;
        }
        const fp = buildEmailContentFingerprint({
          messageId: msg.messageId,
          subject: msg.subject,
          fromAddr: autoClass.fromAddr || senderEmail,
          bodyText: baseBody,
          driveIds: driveLinks.map((d) => d.driveId),
          isDriveShare: autoClass.isDriveShare,
        });
        const existingFp = await ctx.db.read(`kb_email_content_dedupe/${fp}`).catch(() => null);
        if (existingFp?.submissionId) {
          const prevSub = await ctx.db.read(`kb_submissions/${existingFp.submissionId}`).catch(() => null);
          if (prevSub) {
            summary.deduplicatedCount += 1;
            await ctx.db.write(`kb_email_dedupe/${dedupeId}`, {
              id: dedupeId,
              skipped: true,
              reason: 'cross_mailbox_duplicate',
              duplicateOfSubmissionId: prevSub.id,
              fingerprint: fp,
              at: nowIso,
            });
            continue;
          }
        }

        const bodyParts = [];
        if (baseBody) bodyParts.push(baseBody);
        if (primaryDrive) {
          bodyParts.push(`Linked Google Drive Target: ${primaryDrive.webViewLink} (driveId: ${primaryDrive.driveId})`);
        }

        const attachmentMeta = [];
        const gcsObjects = [];
        if (feeder.includeAttachments !== false && Array.isArray(msg.attachments)) {
          for (const att of msg.attachments) {
            try {
              const buf = att.inlineBuffer
                || (att.attachmentId && ctx.workspace.getGmailAttachment
                  ? await ctx.workspace.getGmailAttachment(feeder.mailbox, msg.id, att.attachmentId)
                  : null);
              if (!buf || buf.length === 0) continue;

              const safeName = String(att.filename || 'attachment').replace(/[^A-Za-z0-9._-]/g, '_');
              const objectName = `knowledge-desk/intake/email/${msg.id}/${safeName}`;
              if (ctx.storage?.putObject) {
                const stored = await ctx.storage.putObject(objectName, buf, { contentType: att.mimeType || 'application/octet-stream' }).catch(() => null);
                if (stored?.gcsUri) gcsObjects.push(stored.gcsUri);
              }

              const extracted = await extractDocumentFromBuffer({
                filename: att.filename,
                mimeType: att.mimeType,
                buffer: buf,
              });
              summary.attachmentsExtracted += 1;
              attachmentMeta.push({
                filename: att.filename,
                format: extracted.format,
                size: extracted.size,
                gcsObject: objectName,
                needsVisionOcr: extracted.needsVisionOcr,
              });
              if (extracted.text) {
                bodyParts.push(`## Attachment: ${att.filename}\n${extracted.text}`);
              }
            } catch (attErr) {
              attachmentMeta.push({ filename: att.filename, error: attErr.message });
            }
          }
        }

        const combinedText = [
          `Subject: ${msg.subject}`,
          `From: ${msg.from || senderEmail}`,
          `Mailbox Feeder: ${feeder.name} (${feeder.mailbox})`,
          msg.date ? `Date: ${msg.date}` : '',
          '',
          ...bodyParts,
        ].filter(Boolean).join('\n').trim();

        const inferredCategory = normalizeCategory(`${msg.subject} ${baseBody.slice(0, 600)}`, '');
        const category = inferredCategory || normalizeCategory(feeder.defaultCategory, 'general');
        const knowledgeLayer = normalizeLayer(
          inferKnowledgeLayer({
            originApp: primaryDrive ? 'drive_watch' : (feeder.kind === 'agent_mailbox' ? 'agent_feeder' : 'email_intake'),
            title: msg.subject,
            summary: baseBody,
          }),
          feeder.defaultLayer || 'pulse',
        );
        const abs = abstractDocument(combinedText, { title: msg.subject, category, knowledgeLayer });

        const subId = `sub_mail_${createHash('sha256').update(dedupeId).digest('hex').slice(0, 12)}`;
        const originApp = feeder.kind === 'agent_mailbox' ? 'agent_feeder' : 'email_intake';
        const subRes = await createSubmission(ctx, {
          id: subId,
          kind: 'source_doc',
          originApp,
          sourceMatterRef: primaryDrive ? `drive:${primaryDrive.driveId}` : `gmail:${msg.id}`,
          submittedBy: senderEmail || feeder.mailbox,
          suppressIfDuplicate: true,
          isSimulation: Boolean(feeder.isSimulation),
          wakeCurator: false,
          rawPayload: {
            title: msg.subject || 'Inbound Email Knowledge',
            category,
            knowledgeLayer,
            autoClassify: true,
            ...(primaryDrive ? { driveId: primaryDrive.driveId, webViewLink: primaryDrive.webViewLink } : {}),
            ownerEmail: senderEmail || feeder.mailbox,
            originAgent: feeder.agentName || '',
            feederId: feeder.id,
            abstract: abs.abstract,
            keyFacts: abs.keyFacts,
            keywords: abs.keywords,
            attachments: attachmentMeta,
            gcsObjects,
            contentPreview: combinedText,
          },
        }, actor);

        await Promise.all([
          ctx.db.write(`kb_email_dedupe/${dedupeId}`, {
            id: dedupeId,
            feederId: feeder.id,
            gmailMessageId: msg.id,
            submissionId: subRes.submission.id,
            fingerprint: fp,
            at: nowIso,
          }),
          ctx.db.write(`kb_email_content_dedupe/${fp}`, {
            id: fp,
            submissionId: subRes.submission.id,
            feederId: feeder.id,
            at: nowIso,
          }),
        ]);

        if (subRes.deduplicated) {
          summary.deduplicatedCount += 1;
        } else {
          if (subRes.submission.status !== 'quarantine') {
            createdSubmissions.push(subRes.submission);
          }
          feederIngested += 1;
          summary.ingestedCount += 1;
          summary.submissions.push(subRes.submission.id);
        }
      }

      await ctx.db.write(`kb_feeders/${feeder.id}`, {
        ...feeder,
        lastSyncAt: nowIso,
        lastIngestedCount: (feeder.lastIngestedCount || 0) + feederIngested,
        lastError: null,
        updatedAt: nowIso,
      });
    } catch (err) {
      summary.errors.push({ feederId: feeder.id, mailbox: feeder.mailbox, error: err.message });
      await ctx.db.write(`kb_feeders/${feeder.id}`, {
        ...feeder,
        lastSyncAt: nowIso,
        lastError: err.message.slice(0, 300),
        updatedAt: nowIso,
      }).catch(() => {});
    }
  }

  if (createdSubmissions.length === 1) {
    const s = createdSubmissions[0];
    const targetAction = s.knowledgeLayer === 'pulse' ? 'publish_pulse_update' : 'publish_new_source';
    summary.wake = await wakeParacleteAgent(ctx, {
      eventKey: `${s.submissionNumber}_${ctx.now()}`,
      title: `${s.submissionNumber}: ${s.rawPayload?.title}`,
      entityId: s.id,
      entityNumber: s.submissionNumber,
      portalPath: '/inbox',
      summaryLine: `Layer: ${String(s.knowledgeLayer || 'pulse').toUpperCase()} | Category: ${s.rawPayload?.category} | Origin: ${s.originApp}`,
      instruction: `Run kb-desk-inbox get ${s.id}, inspect any linked Drive target or GCS attachment read-only, run kb-check-pii and kb-search, classify layer & category, and stage a 1-click ${targetAction} card (or dismiss non-knowledge noise via kb-desk-inbox status ${s.id} --to rejected).\nSubmission ID: ${s.id}`,
      meta: {
        submission_id: s.id,
        submission_number: s.submissionNumber,
        origin_app: s.originApp,
        isSimulation: Boolean(s.isSimulation),
      },
    }).catch((err) => ({ error: err.message }));
  } else if (createdSubmissions.length > 1) {
    const listSummary = createdSubmissions
      .map((s) => `- ${s.submissionNumber} (${s.id}): "${s.rawPayload?.title}"`)
      .join('\n');
    summary.wake = await wakeParacleteAgent(ctx, {
      eventKey: `inbox_sync_batch_${ctx.now()}`,
      title: `Inbox Sync (${createdSubmissions.length} feeder submissions queued)`,
      entityId: createdSubmissions[0].id,
      entityNumber: createdSubmissions[0].submissionNumber,
      portalPath: '/inbox',
      summaryLine: `${createdSubmissions.length} synced email/Drive submission(s) ready for Curator triage`,
      instruction: `Run kb-desk-inbox list --status pending_agent --json and inspect these ${createdSubmissions.length} feeder submissions in a batch. Dismiss test/spam noise via kb-desk-inbox status <id> --to rejected, inspect linked Drive targets read-only, scrub PII with kb-check-pii, and stage 1-click review cards via kb-desk-stage create:\n${listSummary}`,
      meta: {
        batch_count: createdSubmissions.length,
        submission_ids: createdSubmissions.map((s) => s.id),
        origin_app: 'agent_feeder',
        isSimulation: createdSubmissions.every((s) => s.isSimulation),
      },
    }).catch((err) => ({ error: err.message }));
  }

  return summary;
}
