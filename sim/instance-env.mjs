// sim/instance-env.mjs: Resolves target Paraclete + Knowledge Desk coordinates from `.local/instance.env`
// and gcloud CLI without hardcoding any organization or project IDs in tracked files.

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createFirestoreClient } from '../lib/desk-core/firestore.mjs';

const DEFAULT_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

export function loadInstanceEnv(repoRoot = DEFAULT_ROOT) {
  const path = join(repoRoot, '.local', 'instance.env');
  const out = {};
  if (existsSync(path)) {
    for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
      const m = /^([A-Za-z0-9_]+)=(.*)$/.exec(line.trim());
      if (m) out[m[1]] = m[2].trim();
    }
  }
  out.PROJECT_ID = process.env.KNOWLEDGE_DESK_PROJECT || out.PROJECT_ID || '';
  out.REGION = process.env.KNOWLEDGE_DESK_REGION || out.REGION || 'us-central1';
  out.ZONE = process.env.KNOWLEDGE_DESK_ZONE || out.ZONE || 'us-central1-a';
  out.VM = process.env.PARACLETE_VM || out.VM || 'paraclete';
  if (!out.PROJECT_ID) {
    throw new Error('Missing PROJECT_ID in .local/instance.env or KNOWLEDGE_DESK_PROJECT env var.');
  }
  return out;
}

export function simContext(deps = {}) {
  const repoRoot = deps.repoRoot || DEFAULT_ROOT;
  const instance = deps.instance || loadInstanceEnv(repoRoot);
  let cachedToken = '';
  let cachedAt = 0;

  const getAccessToken = deps.getAccessToken || (async (force = false) => {
    if (!force && cachedToken && Date.now() - cachedAt < 180_000) return cachedToken;
    const bin = process.platform === 'win32' ? 'gcloud.cmd' : 'gcloud';
    cachedToken = execFileSync(bin, ['auth', 'print-access-token'], {
      encoding: 'utf8',
      shell: process.platform === 'win32',
    }).trim();
    cachedAt = Date.now();
    return cachedToken;
  });

  const hostDb = deps.hostDb || createFirestoreClient({
    projectId: instance.PROJECT_ID,
    databaseId: '(default)',
    getToken: () => getAccessToken(),
    fetch: deps.fetch || globalThis.fetch,
  });

  const deskDb = deps.deskDb || createFirestoreClient({
    projectId: instance.PROJECT_ID,
    databaseId: 'knowledge-desk',
    getToken: () => getAccessToken(),
    fetch: deps.fetch || globalThis.fetch,
  });

  return {
    repoRoot,
    instance,
    getAccessToken,
    hostDb,
    deskDb,
    fetch: deps.fetch || globalThis.fetch,
    now: deps.now || Date.now,
    sleep: deps.sleep || ((ms) => new Promise((r) => setTimeout(r, ms))),
  };
}

export async function pollUntil(fn, { timeoutMs = 600_000, intervalMs = 5000, sleep, now = Date.now } = {}) {
  const deadline = now() + timeoutMs;
  while (now() <= deadline) {
    const val = await fn();
    if (val !== undefined) return { done: true, value: val };
    await sleep(intervalMs);
  }
  return { done: false, value: undefined };
}
