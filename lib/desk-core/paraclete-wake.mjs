// lib/desk-core/paraclete-wake.mjs: Writes structured wakeup intake requests to host
// Paraclete `(default)/intake` so the `knowledge-curator` Brain runs curation triage/audits.

import { ConflictError } from './firestore.mjs';

export async function wakeParacleteAgent(
  ctx,
  {
    prefix = 'knowledge-desk',
    sourceName = 'Knowledge Desk',
    eventKey,
    title,
    entityId,
    entityNumber = '',
    portalPath = '',
    summaryLine = '',
    instruction,
    meta = {},
  },
) {
  const org = (await ctx.db.read('org_settings/default').catch(() => null)) || {};
  if (org.wakeCuratorOnIntake === false) {
    return { skipped: true };
  }

  const cleanKey = String(eventKey || `${entityId}-${Date.now()}`).replace(/[^A-Za-z0-9_-]/g, '_');
  const intakeId = `i-${prefix}-${cleanKey}`;
  const basePortal = org.customDomain ? `https://${org.customDomain}` : (org.defaultUrl || '');
  const portalUrl = portalPath && basePortal ? `${basePortal}${portalPath}` : '';

  const doc = {
    id: intakeId,
    source: 'dashboard',
    status: 'pending',
    created_at: new Date(ctx.now()).toISOString(),
    text: `[${sourceName}] ${title}\n${summaryLine}${portalUrl ? `\nPortal: ${portalUrl}` : ''}\n\n${instruction}`,
    attachments: [],
    source_meta: {
      automated: true,
      channel_msg_id: cleanKey,
      sender: `${prefix}-system`,
      sender_name: sourceName,
      entity_id: entityId,
      entity_number: entityNumber,
      ...meta,
    },
  };
  try {
    await ctx.defaultDb.createOnly(`intake/${intakeId}`, doc);
    return { queued: true, intakeId };
  } catch (err) {
    if (err instanceof ConflictError) return { queued: false, duplicate: true, intakeId };
    throw err;
  }
}
