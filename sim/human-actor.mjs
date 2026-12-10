// sim/human-actor.mjs: OIDC worker client and 1-click Human Reviewer simulation actions.

import { execFileSync } from 'node:child_process';

export function createWorkerTokenProvider(sim, { projectId, workerUrl }) {
  let token = '';
  let fetchedAt = 0;
  return async (force = false) => {
    if (!force && token && Date.now() - fetchedAt < 180_000) return token;
    const gcpToken = await sim.getAccessToken(force);
    const deskSa = `knowledge-desk@${projectId}.iam.gserviceaccount.com`;
    const res = await sim.fetch(
      `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${encodeURIComponent(deskSa)}:generateIdToken`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${gcpToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ audience: workerUrl, includeEmail: true }),
      },
    );
    if (res.ok) {
      const json = await res.json();
      if (json.token) {
        token = json.token;
        fetchedAt = Date.now();
        return token;
      }
    }
    const bin = process.platform === 'win32' ? 'gcloud.cmd' : 'gcloud';
    token = execFileSync(bin, ['auth', 'print-identity-token', `--audiences=${workerUrl}`], {
      encoding: 'utf8',
      shell: process.platform === 'win32',
    }).trim();
    fetchedAt = Date.now();
    return token;
  };
}

export async function deskRequest({ workerUrl, getToken, method = 'GET', path, body = null, fetch = globalThis.fetch }) {
  const token = await getToken();
  const res = await fetch(`${workerUrl}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body !== null ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body !== null ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(30_000),
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = null; }
  if (!res.ok) throw new Error(`${method} ${path} failed (${res.status}): ${json?.error || text}`);
  return json;
}

export async function performCuratorDecision({ workerUrl, getToken, reviewId, optionId, decision, comment = '' }) {
  return deskRequest({
    workerUrl,
    getToken,
    method: 'POST',
    path: `/api/v1/reviews/${encodeURIComponent(reviewId)}/decide`,
    body: {
      ...(optionId ? { optionId } : {}),
      ...(decision ? { decision } : {}),
      ...(comment ? { comment } : {}),
    },
  });
}
