// lib/kb/extract.mjs: Deterministic multi-format document & email attachment extractor for
// Knowledge Desk (zero LLM calls, Node built-ins + optional `pdftotext` from poppler-utils).
// Extracts clean text/Markdown and Q&A rows from .md, .txt, .csv, .tsv, .json, .html, .rtf,
// .docx, .odt, .xlsx, .pptx, .pdf, and .eml (with recursive attachment extraction).

import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { promisify } from 'node:util';
import { inflateRawSync, inflateSync } from 'node:zlib';
import { parseCsvRows, parseQaRows } from '../desk-core/company-knowledge.mjs';

const execFileAsync = promisify(execFile);
const MAX_EXTRACT_CHARS = 250_000;
const MAX_ZIP_ENTRIES = 500;
const MAX_ZIP_ENTRY_BYTES = 15 * 1024 * 1024;

function decodeXmlEntities(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code) || 32))
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16) || 32));
}

/**
 * Minimal ZIP central-directory reader using Node built-in `zlib.inflateRawSync`.
 * Returns `Map<filename, Buffer>` for uncompressed and deflate entries.
 */
export function readZipEntries(buffer) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || '');
  const map = new Map();
  if (buf.length < 22) throw new Error('Invalid ZIP buffer (too small)');

  // Find End of Central Directory signature 0x06054b50 from tail
  let eocdOffset = -1;
  const minOffset = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= minOffset; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) throw new Error('ZIP central directory not found');

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  let pos = cdOffset;

  for (let idx = 0; idx < totalEntries && idx < MAX_ZIP_ENTRIES; idx += 1) {
    if (pos + 46 > buf.length || buf.readUInt32LE(pos) !== 0x02014b50) break;
    const method = buf.readUInt16LE(pos + 10);
    const compSize = buf.readUInt32LE(pos + 20);
    const uncompSize = buf.readUInt32LE(pos + 24);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localHeaderOffset = buf.readUInt32LE(pos + 42);
    const name = buf.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');
    pos += 46 + nameLen + extraLen + commentLen;

    if (name.endsWith('/')) continue;
    if (uncompSize > MAX_ZIP_ENTRY_BYTES || compSize > MAX_ZIP_ENTRY_BYTES) continue;
    if (localHeaderOffset + 30 > buf.length || buf.readUInt32LE(localHeaderOffset) !== 0x04034b50) continue;

    const localNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const compSlice = buf.subarray(dataStart, dataStart + compSize);

    if (method === 0) {
      map.set(name, compSlice);
    } else if (method === 8) {
      try {
        map.set(name, inflateRawSync(compSlice));
      } catch {
        // skip corrupted deflate entry
      }
    }
  }
  return map;
}

export function extractDocxMarkdown(buffer) {
  const entries = readZipEntries(buffer);
  const docXml = entries.get('word/document.xml')?.toString('utf8') || '';
  if (!docXml) return '';

  const lines = [];
  // Extract paragraphs in order while tagging Heading styles
  for (const pMatch of docXml.matchAll(/<w:p\b[^>]*>([\s\S]*?)<\/w:p>/g)) {
    const pXml = pMatch[1];
    const styleMatch = /<w:pStyle\b[^>]*w:val="([^"]+)"/i.exec(pXml);
    const style = styleMatch ? styleMatch[1] : '';
    const textParts = [];
    for (const tMatch of pXml.matchAll(/<w:(?:t|delText)\b[^>]*>([\s\S]*?)<\/w:(?:t|delText)>/g)) {
      textParts.push(decodeXmlEntities(tMatch[1]));
    }
    if (/<w:tab\b/.test(pXml)) textParts.push(' ');
    const line = textParts.join('').replace(/\s+/g, ' ').trim();
    if (!line) continue;
    if (/heading1|title/i.test(style)) lines.push(`# ${line}`);
    else if (/heading2/i.test(style)) lines.push(`## ${line}`);
    else if (/heading3|heading4/i.test(style)) lines.push(`### ${line}`);
    else if (/<w:numPr\b/.test(pXml)) lines.push(`- ${line}`);
    else lines.push(line);
  }
  return lines.join('\n\n').trim();
}

export function extractOdtMarkdown(buffer) {
  const entries = readZipEntries(buffer);
  const xml = entries.get('content.xml')?.toString('utf8') || '';
  if (!xml) return '';
  const lines = [];
  for (const m of xml.matchAll(/<text:(h|p)\b[^>]*>([\s\S]*?)<\/text:\1>/g)) {
    const tag = m[1];
    const text = decodeXmlEntities(m[2].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
    if (!text) continue;
    lines.push(tag === 'h' ? `## ${text}` : text);
  }
  return lines.join('\n\n').trim();
}

export function extractPptxMarkdown(buffer) {
  const entries = readZipEntries(buffer);
  const slides = [...entries.keys()]
    .filter((k) => /^ppt\/slides\/slide\d+\.xml$/i.test(k))
    .sort((a, b) => {
      const na = Number(/slide(\d+)/i.exec(a)?.[1] || 0);
      const nb = Number(/slide(\d+)/i.exec(b)?.[1] || 0);
      return na - nb;
    });
  const out = [];
  for (const key of slides) {
    const num = /slide(\d+)/i.exec(key)?.[1] || '?';
    const xml = entries.get(key)?.toString('utf8') || '';
    const runs = [...xml.matchAll(/<a:t\b[^>]*>([\s\S]*?)<\/a:t>/g)]
      .map((m) => decodeXmlEntities(m[1]).trim())
      .filter(Boolean);
    if (runs.length) out.push(`## Slide ${num}\n${runs.join('\n')}`);
  }
  return out.join('\n\n').trim();
}

function colIndexFromRef(ref) {
  const letters = String(ref || '').replace(/\d+/g, '').toUpperCase();
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return Math.max(0, n - 1);
}

export function extractXlsxTables(buffer) {
  const entries = readZipEntries(buffer);
  const ssXml = entries.get('xl/sharedStrings.xml')?.toString('utf8') || '';
  const sharedStrings = [...ssXml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map((m) =>
    [...m[1].matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((t) => decodeXmlEntities(t[1])).join(''),
  );

  const sheets = [...entries.keys()]
    .filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k))
    .sort((a, b) => Number(/sheet(\d+)/i.exec(a)?.[1] || 0) - Number(/sheet(\d+)/i.exec(b)?.[1] || 0));

  const sections = [];
  const allRows = [];
  for (const key of sheets) {
    const xml = entries.get(key)?.toString('utf8') || '';
    const rows = [];
    for (const rMatch of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
      const cells = [];
      for (const cMatch of rMatch[1].matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)) {
        const attrs = cMatch[1];
        const inner = cMatch[2];
        const ref = /\br="([^"]+)"/.exec(attrs)?.[1] || '';
        const type = /\bt="([^"]+)"/.exec(attrs)?.[1] || '';
        let val = '';
        if (type === 'inlineStr') {
          val = [...inner.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((t) => decodeXmlEntities(t[1])).join('');
        } else {
          const rawV = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(inner)?.[1] || '';
          val = type === 's' ? (sharedStrings[Number(rawV)] ?? rawV) : decodeXmlEntities(rawV);
        }
        const idx = ref ? colIndexFromRef(ref) : cells.length;
        cells[idx] = String(val || '').trim();
      }
      const cleanRow = Array.from({ length: cells.length }, (_, i) => cells[i] ?? '');
      if (cleanRow.some(Boolean)) rows.push(cleanRow);
    }
    if (rows.length > 0) {
      allRows.push(...rows);
      sections.push(rowsToMarkdown(rows, key.replace('xl/worksheets/', '').replace('.xml', '')));
    }
  }
  return { text: sections.join('\n\n').trim(), rows: allRows };
}

export function rowsToMarkdown(rows, heading = '') {
  if (!Array.isArray(rows) || rows.length === 0) return '';
  const width = Math.max(...rows.map((r) => r.length));
  const norm = (r) => Array.from({ length: width }, (_, i) => String(r[i] ?? '').replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim());
  const header = norm(rows[0]);
  const lines = [];
  if (heading) lines.push(`## ${heading}`);
  lines.push(`| ${header.join(' | ')} |`);
  lines.push(`| ${header.map(() => '---').join(' | ')} |`);
  for (const r of rows.slice(1, 250)) {
    lines.push(`| ${norm(r).join(' | ')} |`);
  }
  return lines.join('\n');
}

export function htmlToMarkdown(html) {
  let s = String(html || '');
  s = s.replace(/<(script|style|noscript)[^>]*>[\s\S]*?<\/\1>/gi, ' ');
  s = s.replace(/<h1[^>]*>([\s\S]*?)<\/h1>/gi, '\n# $1\n');
  s = s.replace(/<h2[^>]*>([\s\S]*?)<\/h2>/gi, '\n## $1\n');
  s = s.replace(/<h[3-6][^>]*>([\s\S]*?)<\/h[3-6]>/gi, '\n### $1\n');
  s = s.replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, '\n- $1');
  s = s.replace(/<\/(p|div|tr|section|article|blockquote)>/gi, '\n\n');
  s = s.replace(/<br\s*\/?>/gi, '\n');
  s = s.replace(/<td[^>]*>([\s\S]*?)<\/t[dh]>/gi, ' $1 |');
  s = decodeXmlEntities(s.replace(/<[^>]+>/g, ' '));
  return s.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

export function rtfToPlainText(rtf) {
  const s = String(rtf || '')
    .replace(/\{\\([a-z]+)[^}]*\}/gi, ' ')
    .replace(/\\par\b|\\line\b/gi, '\n')
    .replace(/\\tab\b/gi, '  ')
    .replace(/\\'([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\[a-z]+-?\d* ?/gi, '')
    .replace(/[{}]/g, '');
  return s.replace(/\n{3,}/g, '\n\n').trim();
}

function unescapePdfString(str) {
  return String(str || '')
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '\r')
    .replace(/\\t/g, '\t')
    .replace(/\\([()\\])/g, '$1')
    .replace(/\\([0-7]{1,3})/g, (_, oct) => String.fromCharCode(parseInt(oct, 8)));
}

function extractPdfOperators(content) {
  const pieces = [];
  for (const m of content.matchAll(/\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*Tj\b/g)) {
    pieces.push(unescapePdfString(m[1]));
  }
  for (const arr of content.matchAll(/\[([\s\S]*?)\]\s*TJ\b/g)) {
    const inner = [...arr[1].matchAll(/\(([^()\\]*(?:\\.[^()\\]*)*)\)/g)].map((x) => unescapePdfString(x[1])).join('');
    if (inner) pieces.push(inner);
  }
  return pieces.join(' ').replace(/\s+/g, ' ').trim();
}

export async function extractPdfText(buffer) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || '');
  // Prefer `pdftotext -layout` when available (Cloud Run / Debian container)
  const dir = mkdtempSync(join(tmpdir(), 'kd-pdf-'));
  try {
    const pdfPath = join(dir, 'doc.pdf');
    writeFileSync(pdfPath, buf);
    const { stdout } = await execFileAsync('pdftotext', ['-layout', '-enc', 'UTF-8', pdfPath, '-'], { timeout: 15_000, maxBuffer: 8 * 1024 * 1024 });
    const text = String(stdout || '').replace(/\f/g, '\n\n').trim();
    if (text) return { text, method: 'pdftotext' };
  } catch {
    // Fallback to pure-JS PDF stream scanner when pdftotext is unavailable (e.g. local dev / Windows)
  } finally {
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }

  const rawLatin = buf.toString('latin1');
  const extracted = [];
  for (const m of rawLatin.matchAll(/stream[\r\n]+([\s\S]*?)[\r\n]*endstream/g)) {
    const rawStream = Buffer.from(m[1], 'latin1');
    let content = '';
    try {
      content = inflateSync(rawStream).toString('utf8');
    } catch {
      content = rawStream.toString('utf8');
    }
    const text = extractPdfOperators(content);
    if (text) extracted.push(text);
  }
  const direct = extracted.join('\n').trim() || extractPdfOperators(rawLatin);
  return { text: direct, method: direct ? 'js_stream' : 'none' };
}

function decodeQuotedPrintable(input) {
  return String(input || '')
    .replace(/=\r?\n/g, '')
    .replace(/=([0-9A-F]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

function parseMimeHeaders(headerBlock) {
  const unfolded = String(headerBlock || '').replace(/\r?\n[ \t]+/g, ' ');
  const headers = {};
  for (const line of unfolded.split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    const k = line.slice(0, idx).trim().toLowerCase();
    const v = line.slice(idx + 1).trim();
    headers[k] = v;
  }
  return headers;
}

export async function extractEmlMessage(buffer) {
  const raw = Buffer.isBuffer(buffer) ? buffer.toString('utf8') : String(buffer || '');
  const splitIdx = raw.search(/\r?\n\r?\n/);
  const headerPart = splitIdx >= 0 ? raw.slice(0, splitIdx) : raw;
  const bodyPart = splitIdx >= 0 ? raw.slice(splitIdx).replace(/^\r?\n\r?\n/, '') : '';
  const headers = parseMimeHeaders(headerPart);
  const ct = headers['content-type'] || 'text/plain';
  const boundaryMatch = /boundary="?([^";\r\n]+)"?/i.exec(ct);

  const textParts = [];
  const attachments = [];

  async function walkMime(partCt, partHeaders, partBody) {
    const bMatch = /boundary="?([^";\r\n]+)"?/i.exec(partCt || '');
    if (bMatch) {
      const boundary = `--${bMatch[1]}`;
      const segments = partBody.split(boundary).slice(1);
      for (const seg of segments) {
        if (seg.startsWith('--')) continue;
        const idx = seg.search(/\r?\n\r?\n/);
        if (idx < 0) continue;
        const pHeaders = parseMimeHeaders(seg.slice(0, idx));
        const pBody = seg.slice(idx).replace(/^\r?\n\r?\n/, '').replace(/\r?\n$/, '');
        await walkMime(pHeaders['content-type'] || 'text/plain', pHeaders, pBody);
      }
      return;
    }

    const enc = String(partHeaders['content-transfer-encoding'] || '').trim().toLowerCase();
    const disp = String(partHeaders['content-disposition'] || '');
    const fnMatch = /filename="?([^";\r\n]+)"?/i.exec(disp) || /name="?([^";\r\n]+)"?/i.exec(partCt || '');
    const rawFilename = fnMatch ? fnMatch[1].trim() : '';

    let partBuf;
    if (enc === 'base64') partBuf = Buffer.from(partBody.replace(/\s+/g, ''), 'base64');
    else if (enc === 'quoted-printable') partBuf = Buffer.from(decodeQuotedPrintable(partBody), 'utf8');
    else partBuf = Buffer.from(partBody, 'utf8');

    const mimeClean = String(partCt || 'text/plain').split(';')[0].trim().toLowerCase();
    if (/attachment/i.test(disp) || (rawFilename && !mimeClean.startsWith('text/plain'))) {
      const extracted = await extractDocumentFromBuffer({
        filename: rawFilename || 'attachment.bin',
        mimeType: mimeClean,
        buffer: partBuf,
      });
      attachments.push({ filename: rawFilename || 'attachment.bin', mimeType: mimeClean, size: partBuf.length, extracted });
      if (extracted.text) textParts.push(`### Attachment: ${rawFilename || 'attachment'}\n${extracted.text}`);
      return;
    }

    const str = partBuf.toString('utf8').trim();
    if (!str) return;
    if (mimeClean === 'text/html') textParts.push(htmlToMarkdown(str));
    else textParts.push(str);
  }

  if (boundaryMatch) {
    await walkMime(ct, headers, bodyPart);
  } else {
    await walkMime(ct, headers, bodyPart);
  }

  const headerBanner = [
    headers.subject ? `# ${headers.subject}` : '',
    headers.from ? `From: ${headers.from}` : '',
    headers.date ? `Date: ${headers.date}` : '',
  ].filter(Boolean).join('\n');

  const combined = [headerBanner, ...textParts].filter(Boolean).join('\n\n').slice(0, MAX_EXTRACT_CHARS);
  return {
    subject: headers.subject || '',
    from: headers.from || '',
    date: headers.date || '',
    text: combined,
    attachments,
  };
}

/**
 * Extracts readable text/Markdown, format metadata, and optional Q&A rows from any buffer.
 */
export async function extractDocumentFromBuffer({ filename = 'document.txt', mimeType = '', buffer } = {}) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || '');
  const ext = extname(String(filename || '')).toLowerCase();
  const mime = String(mimeType || '').toLowerCase();

  let format = ext.replace(/^\./, '') || 'txt';
  let text = '';
  let qaRows = [];
  let attachments = [];
  let needsVisionOcr = false;
  let needsAgentInspection = false;

  if (ext === '.md' || ext === '.markdown' || ext === '.txt' || ext === '.log' || ext === '.yaml' || ext === '.yml' || mime.startsWith('text/plain') || mime === 'text/markdown') {
    format = ext.replace(/^\./, '') || 'txt';
    text = buf.toString('utf8').trim();
  } else if (ext === '.json' || mime === 'application/json') {
    format = 'json';
    const raw = buf.toString('utf8').trim();
    try {
      text = JSON.stringify(JSON.parse(raw), null, 2);
    } catch {
      text = raw;
    }
  } else if (ext === '.csv' || ext === '.tsv' || mime === 'text/csv') {
    format = ext === '.tsv' ? 'tsv' : 'csv';
    const raw = ext === '.tsv' ? buf.toString('utf8').replace(/\t/g, ',') : buf.toString('utf8');
    const rows = parseCsvRows(raw);
    qaRows = parseQaRows(rows, { sourceTitle: filename, sourceRef: filename });
    text = rowsToMarkdown(rows, filename) || raw.trim();
  } else if (ext === '.html' || ext === '.htm' || mime === 'text/html') {
    format = 'html';
    text = htmlToMarkdown(buf.toString('utf8'));
  } else if (ext === '.rtf' || mime === 'application/rtf') {
    format = 'rtf';
    text = rtfToPlainText(buf.toString('utf8'));
  } else if (ext === '.docx' || mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
    format = 'docx';
    text = extractDocxMarkdown(buf);
  } else if (ext === '.odt' || mime === 'application/vnd.oasis.opendocument.text') {
    format = 'odt';
    text = extractOdtMarkdown(buf);
  } else if (ext === '.xlsx' || mime === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') {
    format = 'xlsx';
    const res = extractXlsxTables(buf);
    text = res.text;
    qaRows = parseQaRows(res.rows, { sourceTitle: filename, sourceRef: filename });
  } else if (ext === '.pptx' || mime === 'application/vnd.openxmlformats-officedocument.presentationml.presentation') {
    format = 'pptx';
    text = extractPptxMarkdown(buf);
  } else if (ext === '.pdf' || mime === 'application/pdf') {
    format = 'pdf';
    const pdfRes = await extractPdfText(buf);
    text = pdfRes.text;
    if (!text) {
      needsVisionOcr = true;
      needsAgentInspection = true;
      text = `[Scanned or image-only PDF: ${filename} (${buf.length} bytes). Original binary archived in GCS for Curator VM OCR / visual inspection.]`;
    }
  } else if (ext === '.eml' || mime === 'message/rfc822') {
    format = 'eml';
    const eml = await extractEmlMessage(buf);
    text = eml.text;
    attachments = eml.attachments;
  } else if (/\.(png|jpe?g|webp|gif)$/i.test(ext) || mime.startsWith('image/')) {
    format = ext.replace(/^\./, '') || 'image';
    needsAgentInspection = true;
    text = `[Image file: ${filename} (${buf.length} bytes). Archived in GCS for Curator inspection.]`;
  } else {
    // Attempt safe UTF-8 text decode if mostly printable, else archive binary for Curator VM
    const sample = buf.subarray(0, 4096).toString('utf8');
    const binaryControls = (sample.match(/[\x00-\x08\x0E-\x1F]/g) || []).length;
    if (binaryControls > 8) {
      needsAgentInspection = true;
      text = `[Binary file: ${filename} (${mime || ext || 'unknown'}, ${buf.length} bytes). Archived in GCS for Curator inspection.]`;
    } else {
      text = buf.toString('utf8').trim();
    }
  }

  return {
    filename,
    format,
    mimeType: mime || 'application/octet-stream',
    size: buf.length,
    text: String(text || '').slice(0, MAX_EXTRACT_CHARS),
    qaRows,
    attachments,
    needsVisionOcr,
    needsAgentInspection,
  };
}
