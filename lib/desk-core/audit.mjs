// lib/desk-core/audit.mjs: Tamper-evident SHA-256 hash-chained audit ledger stored in
// Firestore `kb_audit_events` + `kb_audit_days`.

import { createHash, randomBytes } from 'node:crypto';
import { ConflictError } from './firestore.mjs';

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const GENESIS_HASH = '0'.repeat(64);

function encodeCrockfordTime(ms) {
  let t = Math.max(0, Math.floor(ms));
  let out = '';
  for (let i = 0; i < 10; i += 1) {
    out = CROCKFORD[t % 32] + out;
    t = Math.floor(t / 32);
  }
  return out;
}

export function newEventId(nowMs = Date.now(), randBytes = randomBytes(10)) {
  let tail = '';
  for (let i = 0; i < 16; i += 1) {
    const b = randBytes[i % randBytes.length];
    tail += CROCKFORD[(b ^ (i * 17)) & 31];
  }
  return `evt_${encodeCrockfordTime(nowMs)}${tail}`;
}

export function newTraceId() {
  return `trc_${randomBytes(12).toString('hex')}`;
}

export function canonicalJson(value) {
  if (value === null || value === undefined) return 'null';
  if (typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
}

export function computeEventHash(prevHash, coreEvent) {
  const material = `${prevHash || GENESIS_HASH}|${canonicalJson(coreEvent)}`;
  return createHash('sha256').update(material, 'utf8').digest('hex');
}

function summarizeEvent(e) {
  const who = e.actor?.email || e.actor?.id || 'system';
  const target = e.targetNumber || e.targetId || 'system';
  return `${e.timestamp} | ${e.action} | ${e.actor?.type || 'system'}:${who} | ${target} — ${e.summary || ''}`.trim();
}

export async function recordAuditEvent(
  { db, now = () => Date.now() },
  {
    traceId = newTraceId(),
    parentEventId = null,
    action,
    summary = '',
    actor = { type: 'system', id: 'system', email: 'system', authMethod: 'internal', role: 'system' },
    targetId = null,
    targetNumber = null,
    submissionId = null,
    reviewId = null,
    conflictId = null,
    sourceId = null,
    precedentId = null,
    tags = [],
    meta = {},
  },
) {
  if (!action) throw new Error('recordAuditEvent: action is required');

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const ms = now();
    const timestamp = new Date(ms).toISOString();
    const dayKey = timestamp.slice(0, 10);
    const dayPath = `kb_audit_days/${dayKey}`;
    const checkpoint = await db.read(dayPath);
    const prevHash = checkpoint?.headHash || GENESIS_HASH;
    const seq = (checkpoint?.seq || 0) + 1;
    const eventId = newEventId(ms + attempt);

    const coreEvent = {
      eventId,
      dayKey,
      seq,
      timestamp,
      traceId,
      parentEventId,
      action,
      summary: String(summary || '').slice(0, 500),
      actor: {
        type: actor?.type || 'system',
        id: actor?.id || 'system',
        email: actor?.email || 'system',
        authMethod: actor?.authMethod || 'internal',
        role: actor?.role || 'system',
      },
      targetId,
      targetNumber,
      submissionId,
      reviewId,
      conflictId,
      sourceId,
      precedentId,
      tags: [...new Set((tags || []).filter(Boolean))].sort(),
      meta,
    };

    const eventHash = computeEventHash(prevHash, coreEvent);
    const fullRecord = { ...coreEvent, prevHash, eventHash };

    try {
      const nextCheckpoint = { dayKey, seq, headHash: eventHash, lastEventId: eventId, updatedAt: timestamp };
      if (checkpoint?._updateTime) {
        await db.updateIfUnmodified(dayPath, nextCheckpoint, checkpoint._updateTime);
      } else {
        await db.createOnly(dayPath, nextCheckpoint);
      }
      await db.createOnly(`kb_audit_events/${eventId}`, fullRecord);
      return fullRecord;
    } catch (err) {
      if (err instanceof ConflictError && attempt < 4) continue;
      throw err;
    }
  }
  throw new Error('recordAuditEvent exhausted optimistic concurrency retries');
}

export async function queryAuditEvents(
  { db },
  { targetId = '', traceId = '', actionPrefix = '', actorEmail = '', limit = 100 } = {},
) {
  const all = await db.listCollection('kb_audit_events', { pageSize: 500 }).catch(() => []);
  const filtered = all
    .filter((e) => {
      if (targetId && e.targetId !== targetId && e.targetNumber !== targetId && e.submissionId !== targetId && e.reviewId !== targetId) {
        return false;
      }
      if (traceId && e.traceId !== traceId) return false;
      if (actionPrefix && !String(e.action || '').startsWith(actionPrefix)) return false;
      if (actorEmail && String(e.actor?.email || '').toLowerCase() !== actorEmail.toLowerCase()) return false;
      return true;
    })
    .sort((a, b) => String(b.timestamp || '').localeCompare(String(a.timestamp || '')) || (b.seq || 0) - (a.seq || 0));

  const cap = Math.min(Math.max(Number(limit) || 100, 1), 500);
  const events = filtered.slice(0, cap).map((e) => ({
    ...e,
    line: summarizeEvent(e),
  }));
  return { total: filtered.length, events };
}

function coreFieldsFromEvent(e) {
  return {
    eventId: e.eventId,
    dayKey: e.dayKey,
    seq: e.seq,
    timestamp: e.timestamp,
    traceId: e.traceId,
    parentEventId: e.parentEventId ?? null,
    action: e.action,
    summary: e.summary || '',
    actor: e.actor,
    targetId: e.targetId ?? null,
    targetNumber: e.targetNumber ?? null,
    submissionId: e.submissionId ?? null,
    reviewId: e.reviewId ?? null,
    conflictId: e.conflictId ?? null,
    sourceId: e.sourceId ?? null,
    precedentId: e.precedentId ?? null,
    tags: Array.isArray(e.tags) ? e.tags : [],
    meta: e.meta || {},
  };
}

export async function verifyAuditChain({ db }, { day = '' } = {}) {
  const [events, days] = await Promise.all([
    db.listCollection('kb_audit_events', { pageSize: 500 }).catch(() => []),
    db.listCollection('kb_audit_days', { pageSize: 200 }).catch(() => []),
  ]);

  const byDay = new Map();
  for (const evt of events) {
    if (day && evt.dayKey !== day) continue;
    const list = byDay.get(evt.dayKey) || [];
    list.push(evt);
    byDay.set(evt.dayKey, list);
  }

  const broken = [];
  let checkedEvents = 0;

  for (const [dayKey, dayEvents] of byDay.entries()) {
    const ordered = [...dayEvents].sort((a, b) => (a.seq || 0) - (b.seq || 0));
    let expectedPrev = GENESIS_HASH;
    for (const evt of ordered) {
      checkedEvents += 1;
      if (evt.prevHash !== expectedPrev) {
        broken.push({ dayKey, eventId: evt.eventId, reason: 'prevHash mismatch' });
      }
      const recomputed = computeEventHash(evt.prevHash, coreFieldsFromEvent(evt));
      if (recomputed !== evt.eventHash) {
        broken.push({ dayKey, eventId: evt.eventId, reason: 'eventHash mismatch' });
      }
      expectedPrev = evt.eventHash;
    }
    const dayHead = days.find((d) => d.dayKey === dayKey || d.id === dayKey);
    if (dayHead && ordered.length > 0 && dayHead.headHash !== ordered[ordered.length - 1].eventHash) {
      broken.push({ dayKey, eventId: dayHead.lastEventId || '', reason: 'day checkpoint headHash mismatch' });
    }
  }

  return {
    verified: broken.length === 0,
    checkedDays: byDay.size,
    checkedEvents,
    totalEvents: events.length,
    broken,
  };
}
