import { randomUUID } from 'node:crypto';
import { apiHandler } from '@/lib/kb/route.mjs';
import {
  abstractDocument,
  detectUnredactedPii,
  inferKnowledgeLayer,
  normalizeCategory,
  normalizeLayer,
  upsertCompanyPrecedent,
  upsertCompanySource,
} from '@/lib/desk-core/company-knowledge.mjs';
import { newTraceId, recordAuditEvent } from '@/lib/desk-core/audit.mjs';
import { extractDocumentFromBuffer } from '@/lib/kb/extract.mjs';
import { createSubmission, detectPromptInjection } from '@/lib/kb/submissions.mjs';
import { wakeParacleteAgent } from '@/lib/desk-core/paraclete-wake.mjs';

export const dynamic = 'force-dynamic';

export const POST = apiHandler(async ({ req, ctx, actor }) => {
  const ct = String(req.headers.get('content-type') || '').toLowerCase();
  let files = [];
  let categoryRaw = '';
  let layerRaw = '';
  let directIndex = false;
  let ownerEmail = '';
  let importQa = false;
  let isSimulation = false;
  let wakeCurator = true;

  if (ct.includes('multipart/form-data')) {
    const form = await req.formData();
    const collected = [...form.getAll('files'), ...form.getAll('file')].filter(Boolean);
    for (const item of collected) {
      if (typeof item === 'object' && typeof item.arrayBuffer === 'function') {
        files.push({
          filename: item.name || `upload-${files.length + 1}.txt`,
          mimeType: item.type || 'application/octet-stream',
          buffer: Buffer.from(await item.arrayBuffer()),
        });
      }
    }
    categoryRaw = String(form.get('category') || '').trim();
    layerRaw = String(form.get('knowledgeLayer') || form.get('layer') || '').trim();
    directIndex = String(form.get('directIndex') || '') === 'true';
    importQa = String(form.get('importQa') || '') === 'true';
    ownerEmail = String(form.get('ownerEmail') || actor.email || '').trim();
    isSimulation = String(form.get('isSimulation') || '') === 'true';
    wakeCurator = String(form.get('wakeCurator') || 'true') !== 'false';
  } else {
    const body = await req.json();
    const list = Array.isArray(body.files) ? body.files : (body.filename || body.content ? [body] : []);
    for (const f of list) {
      const buf = f.contentBase64
        ? Buffer.from(f.contentBase64, 'base64')
        : Buffer.from(String(f.content || ''), 'utf8');
      files.push({
        filename: String(f.filename || f.title || 'document.txt'),
        mimeType: String(f.mimeType || 'text/plain'),
        buffer: buf,
      });
    }
    categoryRaw = String(body.category || '').trim();
    layerRaw = String(body.knowledgeLayer || body.layer || '').trim();
    directIndex = body.directIndex === true;
    importQa = body.importQa === true;
    ownerEmail = String(body.ownerEmail || actor.email || '').trim();
    isSimulation = Boolean(body.isSimulation);
    wakeCurator = body.wakeCurator !== false;
  }

  if (files.length === 0) {
    throw Object.assign(new Error('No files attached to upload'), { status: 400 });
  }

  const autoClassify = !categoryRaw && !layerRaw && !directIndex;
  const queuedSubmissions = [];
  const results = [];
  for (const file of files) {
    const extracted = await extractDocumentFromBuffer(file);
    const title = file.filename.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim() || file.filename;
    const category = normalizeCategory(categoryRaw || title, 'general');
    const knowledgeLayer = layerRaw
      ? normalizeLayer(layerRaw, 'core')
      : inferKnowledgeLayer({ originApp: 'upload_drop', title, summary: extracted.text });

    const safeName = file.filename.replace(/[^A-Za-z0-9._-]/g, '_');
    const objectName = `knowledge-desk/intake/drops/${new Date(ctx.now()).toISOString().slice(0, 10)}/${randomUUID().slice(0, 8)}_${safeName}`;
    let gcsUri = '';
    if (ctx.storage?.putObject && !isSimulation) {
      const stored = await ctx.storage.putObject(objectName, file.buffer, { contentType: file.mimeType }).catch(() => null);
      if (stored?.gcsUri) gcsUri = stored.gcsUri;
    }

    const injection = detectPromptInjection(`${title}\n${extracted.text}`);
    const canDirectPublish = directIndex && (actor.role === 'admin' || actor.role === 'curator') && !injection.hit && !extracted.needsAgentInspection;

    if (canDirectPublish && (importQa || extracted.qaRows?.length > 0)) {
      const cleanRows = [];
      let blockedPiiCount = 0;
      for (const qa of extracted.qaRows) {
        const pii = detectUnredactedPii(`${qa.question}\n${qa.approvedAnswer}`);
        if (pii.hasPii) {
          blockedPiiCount += 1;
          continue;
        }
        cleanRows.push(await upsertCompanyPrecedent(ctx, {
          ...qa,
          category: qa.category || category,
          sourceOrigin: 'upload_drop',
          sourceRef: file.filename,
          approvedBy: actor.email || 'curator',
          isSimulation,
        }));
      }
      if (cleanRows.length > 0 && blockedPiiCount === 0) {
        await recordAuditEvent(ctx, {
          traceId: newTraceId(),
          action: 'upload.direct_qa_indexed',
          summary: `Directly imported ${cleanRows.length} clean Q&A precedents from ${file.filename}`,
          actor,
          tags: ['UPLOAD', 'Q_AND_A', category],
        });
        results.push({
          filename: file.filename,
          format: extracted.format,
          mode: 'direct_precedents',
          importedCount: cleanRows.length,
          category,
          knowledgeLayer: 'core',
        });
        continue;
      }
    }

    if (canDirectPublish && extracted.text.trim()) {
      const abs = abstractDocument(extracted.text, { title, category, knowledgeLayer });
      const source = await upsertCompanySource(ctx, {
        kind: 'uploaded_file',
        knowledgeLayer,
        title,
        category,
        mimeType: file.mimeType,
        ownerEmail,
        originType: 'upload_drop',
        attachments: [{ filename: file.filename, format: extracted.format, size: file.buffer.length, gcsObject: gcsUri || objectName }],
        gcsObjects: gcsUri ? [gcsUri] : [],
        abstract: abs.abstract,
        keyFacts: abs.keyFacts,
        keywords: abs.keywords,
        content: extracted.text,
        syncedBy: actor.email || 'curator',
        isSimulation,
      });
      await recordAuditEvent(ctx, {
        traceId: newTraceId(),
        action: 'upload.direct_source_indexed',
        summary: `Directly indexed ${file.filename} into [${knowledgeLayer}/${category}] (${source.id})`,
        actor,
        targetId: source.id,
        sourceId: source.id,
        tags: ['UPLOAD', knowledgeLayer, category],
      });
      results.push({
        filename: file.filename,
        format: extracted.format,
        mode: 'direct_source',
        source,
        category,
        knowledgeLayer,
      });
      continue;
    }

    const sub = await createSubmission(ctx, {
      kind: extracted.qaRows?.length > 0 ? 'qa_sheet' : 'source_doc',
      originApp: 'upload_drop',
      sourceMatterRef: gcsUri || `drop:${file.filename}`,
      isSimulation,
      wakeCurator: files.length === 1 ? wakeCurator : false,
      countHumanChars: false,
      rawPayload: {
        title,
        category,
        knowledgeLayer,
        autoClassify,
        ownerEmail,
        attachments: [
          {
            filename: file.filename,
            format: extracted.format,
            size: file.buffer.length,
            gcsObject: gcsUri || objectName,
            needsVisionOcr: extracted.needsVisionOcr,
            needsAgentInspection: extracted.needsAgentInspection,
          },
        ],
        gcsObjects: gcsUri ? [gcsUri] : [],
        contentPreview: extracted.text,
      },
    }, actor);

    if (sub?.submission && sub.submission.status !== 'quarantine') {
      queuedSubmissions.push(sub.submission);
    }

    results.push({
      filename: file.filename,
      format: extracted.format,
      mode: 'submission',
      submission: sub.submission,
      category,
      knowledgeLayer,
      autoClassify,
      qaRowsDetected: extracted.qaRows?.length || 0,
      needsVisionOcr: extracted.needsVisionOcr,
    });
  }

  let batchWake = null;
  if (files.length > 1 && wakeCurator && queuedSubmissions.length > 0) {
    const nowMs = ctx.now();
    const listSummary = queuedSubmissions
      .map((s) => `- ${s.submissionNumber} (${s.id}): "${s.rawPayload?.title}"`)
      .join('\n');
    batchWake = await wakeParacleteAgent(ctx, {
      eventKey: `drop_batch_${nowMs}`,
      title: `Batch Upload (${queuedSubmissions.length} files queued for Curator staging)`,
      entityId: queuedSubmissions[0].id,
      entityNumber: queuedSubmissions[0].submissionNumber,
      portalPath: '/inbox',
      summaryLine: `${queuedSubmissions.length} dropped document(s) queued without user pre-classification`,
      instruction: `Run kb-desk-inbox list --status pending_agent --json and inspect these dropped files together. For each item, read its content/attachments, run kb-check-pii and kb-search, classify Core Canon vs Live Pulse (or Q&A Precedents) & category, and stage a 1-click review card via kb-desk-stage create:\n${listSummary}`,
      meta: {
        batch_count: queuedSubmissions.length,
        submission_ids: queuedSubmissions.map((s) => s.id),
        origin_app: 'upload_drop',
        isSimulation,
      },
    }).catch((err) => ({ error: err.message }));
  }

  return { ok: true, count: results.length, results, ...(batchWake ? { wake: batchWake } : {}) };
}, { roles: ['admin', 'curator', 'agent', 'submitter'] });
