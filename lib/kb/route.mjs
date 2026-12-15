// lib/kb/route.mjs: Standardized Next.js App Router handler wrapper with IAP/OIDC auth & RBAC.

import { NextResponse } from 'next/server';
import { authenticateRequest, requireRole } from '../desk-core/auth.mjs';
import { createRequestContext } from './runtime.mjs';

export function apiHandler(fn, { roles = ['admin', 'curator', 'agent'] } = {}) {
  return async function handler(req, routeCtx = {}) {
    try {
      const ctx = await createRequestContext();
      const actor = await authenticateRequest(req, ctx, {
        deskName: 'Knowledge Desk',
        iapAudienceEnv: 'KNOWLEDGE_DESK_IAP_AUDIENCE',
      });
      if (roles?.length) requireRole(actor, roles);
      const params = routeCtx?.params ? await routeCtx.params : {};
      const result = await fn({ req, ctx, actor, params });
      if (result instanceof Response) return result;
      return NextResponse.json(result ?? { ok: true });
    } catch (err) {
      const status = Number(err?.status) || 500;
      if (status >= 500) {
        console.error('[knowledge-desk] 5xx', {
          url: req?.url || '',
          status,
          code: err?.code || '',
          message: err?.message || String(err),
          stack: err?.stack || '',
        });
      }
      return NextResponse.json(
        {
          error: err?.message || 'Internal server error',
          ...(err?.code ? { code: err.code } : {}),
        },
        { status },
      );
    }
  };
}
