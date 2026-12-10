import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { extractDocumentFromBuffer } from '../lib/kb/extract.mjs';

function buildZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const [name, content] of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const dataBuf = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
    const compBuf = deflateRawSync(dataBuf);

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(compBuf.length, 18);
    local.writeUInt32LE(dataBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    nameBuf.copy(local, 30);
    localParts.push(local, compBuf);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(8, 10);
    central.writeUInt32LE(compBuf.length, 20);
    central.writeUInt32LE(dataBuf.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);
    centralParts.push(central);

    offset += local.length + compBuf.length;
  }

  const cdBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

test('extractDocumentFromBuffer handles docx, xlsx Q&A, pptx, html, and eml with nested attachment', async () => {
  const docxBuf = buildZip([[
    'word/document.xml',
    '<w:document><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Security Architecture</w:t></w:r></w:p><w:p><w:r><w:t>Keys rotate every 90 days.</w:t></w:r></w:p></w:body></w:document>',
  ]]);
  const docxRes = await extractDocumentFromBuffer({ filename: 'security.docx', buffer: docxBuf });
  assert.equal(docxRes.format, 'docx');
  assert.match(docxRes.text, /# Security Architecture/);
  assert.match(docxRes.text, /Keys rotate every 90 days/);

  const xlsxBuf = buildZip([
    ['xl/sharedStrings.xml', '<sst><si><t>Question</t></si><si><t>Approved Answer</t></si><si><t>SOC 2 status?</t></si><si><t>SOC 2 Type II certified.</t></si></sst>'],
    ['xl/worksheets/sheet1.xml', '<worksheet><sheetData><row><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row><c r="A2" t="s"><v>2</v></c><c r="B2" t="s"><v>3</v></c></row></sheetData></worksheet>'],
  ]);
  const xlsxRes = await extractDocumentFromBuffer({ filename: 'questionnaire.xlsx', buffer: xlsxBuf });
  assert.equal(xlsxRes.format, 'xlsx');
  assert.equal(xlsxRes.qaRows.length, 1);
  assert.equal(xlsxRes.qaRows[0].question, 'SOC 2 status?');

  const pptxBuf = buildZip([[
    'ppt/slides/slide1.xml',
    '<p:sld><p:cSld><p:spTree><p:sp><p:txBody><a:p><a:r><a:t>Q4 Roadmap Launch</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>',
  ]]);
  const pptxRes = await extractDocumentFromBuffer({ filename: 'deck.pptx', buffer: pptxBuf });
  assert.equal(pptxRes.format, 'pptx');
  assert.match(pptxRes.text, /Slide 1/);
  assert.match(pptxRes.text, /Q4 Roadmap Launch/);

  const nestedCsv = Buffer.from('Question,Answer\nEncryption at rest?,AES-256-GCM with Cloud KMS.\n', 'utf8').toString('base64');
  const eml = [
    'From: lead@example.com',
    'Subject: Weekly Security Digest',
    'MIME-Version: 1.0',
    'Content-Type: multipart/mixed; boundary="BOUND1"',
    '',
    '--BOUND1',
    'Content-Type: text/html; charset=utf-8',
    '',
    '<h1>Weekly Digest</h1><p>No incidents this week.</p>',
    '--BOUND1',
    'Content-Type: text/csv; name="faq.csv"',
    'Content-Disposition: attachment; filename="faq.csv"',
    'Content-Transfer-Encoding: base64',
    '',
    nestedCsv,
    '--BOUND1--',
  ].join('\r\n');
  const emlRes = await extractDocumentFromBuffer({ filename: 'digest.eml', buffer: Buffer.from(eml, 'utf8') });
  assert.equal(emlRes.format, 'eml');
  assert.equal(emlRes.attachments.length, 1);
  assert.match(emlRes.text, /# Weekly Security Digest/);
  assert.match(emlRes.text, /AES-256-GCM/);
});
