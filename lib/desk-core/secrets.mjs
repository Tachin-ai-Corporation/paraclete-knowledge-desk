// lib/desk-core/secrets.mjs: Minimal REST client for Google Cloud Secret Manager using the
// runtime's metadata OAuth token (or test fake). Keeps third-party connector secrets out of Firestore.

import { getGcpAccessToken } from './firestore.mjs';

const SECRET_MANAGER_HOST = 'https://secretmanager.googleapis.com/v1';

/**
 * Creates a Secret Manager client scoped to `projectId`.
 *
 * @param {object} [opts]
 * @param {string} opts.projectId
 * @param {typeof globalThis.fetch} [opts.fetch]
 * @param {() => Promise<string>} [opts.getAccessToken]
 */
export function createSecretManagerClient({
  projectId,
  fetch = globalThis.fetch,
  getAccessToken = null,
} = {}) {
  const tokenFn = typeof getAccessToken === 'function'
    ? getAccessToken
    : () => getGcpAccessToken({ fetch });

  async function request(path, init = {}) {
    if (!projectId) throw new Error('Secret Manager requires projectId');
    const token = await tokenFn();
    const res = await fetch(`${SECRET_MANAGER_HOST}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        ...(init.headers || {}),
      },
      signal: init.signal || AbortSignal.timeout(10_000),
    });
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { status: res.status, ok: res.ok, json, text };
  }

  async function ensureSecret(secretId) {
    const check = await request(`/projects/${encodeURIComponent(projectId)}/secrets/${encodeURIComponent(secretId)}`);
    if (check.ok) return;
    if (check.status !== 404) {
      throw new Error(`Secret Manager describe failed (${check.status}): ${check.json?.error?.message || check.text}`);
    }
    const created = await request(
      `/projects/${encodeURIComponent(projectId)}/secrets?secretId=${encodeURIComponent(secretId)}`,
      {
        method: 'POST',
        body: JSON.stringify({ replication: { automatic: {} } }),
      },
    );
    if (!created.ok && created.status !== 409) {
      throw new Error(`Secret Manager create failed (${created.status}): ${created.json?.error?.message || created.text}`);
    }
  }

  return {
    async putSecretValue(secretId, plaintext) {
      await ensureSecret(secretId);
      const data = Buffer.from(String(plaintext ?? ''), 'utf8').toString('base64');
      const res = await request(
        `/projects/${encodeURIComponent(projectId)}/secrets/${encodeURIComponent(secretId)}:addVersion`,
        {
          method: 'POST',
          body: JSON.stringify({ payload: { data } }),
        },
      );
      if (!res.ok) {
        throw new Error(`Secret Manager addVersion failed (${res.status}): ${res.json?.error?.message || res.text}`);
      }
      return { secretId, versionName: res.json?.name || '' };
    },

    async getSecretValue(secretId) {
      const res = await request(
        `/projects/${encodeURIComponent(projectId)}/secrets/${encodeURIComponent(secretId)}/versions/latest:access`,
      );
      if (res.status === 404 || res.status === 403) {
        if (res.status === 404) return null;
      }
      if (!res.ok) {
        throw new Error(`Secret Manager access failed (${res.status}): ${res.json?.error?.message || res.text}`);
      }
      const b64 = res.json?.payload?.data || '';
      return b64 ? Buffer.from(b64, 'base64').toString('utf8') : '';
    },

    async deleteSecret(secretId) {
      const res = await request(
        `/projects/${encodeURIComponent(projectId)}/secrets/${encodeURIComponent(secretId)}`,
        { method: 'DELETE' },
      );
      if (!res.ok && res.status !== 404) {
        throw new Error(`Secret Manager delete failed (${res.status}): ${res.json?.error?.message || res.text}`);
      }
      return { deleted: res.status !== 404 };
    },
  };
}
