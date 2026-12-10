import { apiHandler } from '@/lib/kb/route.mjs';
import { newTraceId, recordAuditEvent } from '@/lib/desk-core/audit.mjs';

export const dynamic = 'force-dynamic';

export const GET = apiHandler(async ({ ctx }) => {
  const org = (await ctx.db.read('org_settings/default').catch(() => null)) || {};
  return { org };
}, { roles: ['admin', 'curator'] });

export const PATCH = apiHandler(async ({ req, ctx, actor }) => {
  const body = await req.json();
  const cur = (await ctx.db.read('org_settings/default').catch(() => null)) || {};
  const next = {
    ...cur,
    ...(Array.isArray(body.allowedSpokeProjects) ? { allowedSpokeProjects: body.allowedSpokeProjects.map((s) => String(s).trim()).filter(Boolean) } : {}),
    ...(Array.isArray(body.allowedSpokeServiceAccounts) ? { allowedSpokeServiceAccounts: body.allowedSpokeServiceAccounts.map((s) => String(s).trim().toLowerCase()).filter(Boolean) } : {}),
    ...(body.defaultFreshnessDays ? { defaultFreshnessDays: Number(body.defaultFreshnessDays) } : {}),
    ...(body.inboxAddress ? { inboxAddress: String(body.inboxAddress).trim().toLowerCase() } : {}),
    ...(body.wakeCuratorOnIntake !== undefined ? { wakeCuratorOnIntake: Boolean(body.wakeCuratorOnIntake) } : {}),
    updatedAt: new Date(ctx.now()).toISOString(),
  };
  await ctx.db.write('org_settings/default', next);
  await recordAuditEvent(ctx, {
    traceId: newTraceId(),
    action: 'settings.updated',
    summary: 'Updated Knowledge Desk org settings',
    actor,
  });
  return { ok: true, org: next };
}, { roles: ['admin'] });
