// lib/kb/inbox-sync.mjs: Reads Curator & connected Paraclete Agent Workspace mailboxes read-only
// via DWD Gmail, extracts body + PDF/DOCX/XLSX/PPTX/CSV/EML attachments, archives attachments
// in GCS, classifies Core vs Pulse + category, and feeds `kb_submissions` deterministically.

import { createHash } from 'node:crypto';
import { abstractDocument, inferKnowledgeLayer, normalizeCategory, normalizeLayer } from '../desk-core/company-knowledge.mjs';
import { extractDocumentFromBuffer } from './extract.mjs';
import { listFeeders } from './feeders.mjs';
import { createSubmission } from './submissions.mjs';

const AUTOMATED_SENDER = /^(mailer-daemon|postmaster|noreply|no-reply|donotreply|do-not-reply|auto-confirm|calendar-notification|bounces?)@/i;

function extractEmailAddr(headerVal) {
  const s = String(headerVal || '').trim();
  const m = /<([^<>\s]+@[^<>\s]+)>/.exec(s) || /([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/.exec(s);
  return m ? m[1].toLowerCase() : '';
}

function isAutomatedEmail(msg, mailbox) {
  const auto = String(msg?.autoSubmitted || '').toLowerCase();
  const prec = String(msg?.precedence || '').toLowerCase();
  if (auto && auto !== 'no') return true;
  if (/^(bulk|junk|auto_reply)$/.test(prec)) return true;
  const sender = extractEmailAddr(msg?.replyTo || msg?.xOriginalSender || msg?.from);
  if (!sender || AUTOMATED_SENDER.test(sender) || /[._-]noreply@/i.test(sender)) return true;
  if (mailbox && sender === mailbox.toLowerCase()) return true;
  return false;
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
    attachmentsExtracted: 0,
    submissions: [],
    errors: [],
  };

  if (!ctx.workspace?.listGmailMessages) {
    return summary;
  }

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
        if (isAutomatedEmail(msg, feeder.mailbox)) {
          await ctx.db.write(`kb_email_dedupe/${dedupeId}`, { id: dedupeId, skipped: true, reason: 'automated', at: nowIso });
          continue;
        }

        const senderEmail = extractEmailAddr(msg.replyTo || msg.xOriginalSender || msg.from);
        const bodyParts = [];
        let baseBody = String(msg.textBody || '').trim();
        if (!baseBody && msg.htmlBody) {
          const htmlParsed = await extractDocumentFromBuffer({
            filename: 'email-body.html',
            mimeType: 'text/html',
            buffer: Buffer.from(msg.htmlBody, 'utf8'),
          });
          baseBody = htmlParsed.text;
        }
        if (baseBody) bodyParts.push(baseBody);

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

        const category = normalizeCategory(`${msg.subject} ${feeder.defaultCategory}`, feeder.defaultCategory || 'general');
        const knowledgeLayer = normalizeLayer(
          feeder.kind === 'agent_mailbox'
            ? inferKnowledgeLayer({ knowledgeLayer: feeder.defaultLayer, originApp: 'agent_feeder', title: msg.subject })
            : inferKnowledgeLayer({ originApp: 'email_intake', title: msg.subject, summary: baseBody }),
          feeder.defaultLayer || 'pulse',
        );
        const abs = abstractDocument(combinedText, { title: msg.subject, category, knowledgeLayer });

        const subId = `sub_mail_${createHash('sha256').update(dedupeId).digest('hex').slice(0, 12)}`;
        const originApp = feeder.kind === 'agent_mailbox' ? 'agent_feeder' : 'email_intake';
        const subRes = await createSubmission(ctx, {
          id: subId,
          kind: 'source_doc',
          originApp,
          sourceMatterRef: `gmail:${msg.id}`,
          submittedBy: senderEmail || feeder.mailbox,
          isSimulation: Boolean(feeder.isSimulation),
          rawPayload: {
            title: msg.subject || 'Inbound Email Knowledge',
            category,
            knowledgeLayer,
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

        await ctx.db.write(`kb_email_dedupe/${dedupeId}`, {
          id: dedupeId,
          feederId: feeder.id,
          gmailMessageId: msg.id,
          submissionId: subRes.submission.id,
          at: nowIso,
        });

        feederIngested += 1;
        summary.ingestedCount += 1;
        summary.submissions.push(subRes.submission.id);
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

  return summary;
}
