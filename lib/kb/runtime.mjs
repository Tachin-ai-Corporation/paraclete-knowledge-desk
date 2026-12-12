// lib/kb/runtime.mjs: Request context builder for Knowledge Desk API routes and background tasks.
// Targets both the `knowledge-desk` Firestore database and host `(default)` database,
// read-only DWD Drive/Gmail, and GCS bucket archive.

import { createFirestoreClient, resolveRuntimeConfig } from '../desk-core/firestore.mjs';
import { createWorkspaceClient } from '../desk-core/dwd-workspace.mjs';
import { createStorageClient } from '../desk-core/storage.mjs';
import { createSecretManagerClient } from '../desk-core/secrets.mjs';

export async function createRequestContext(overrides = {}) {
  const config = overrides.config || (await resolveRuntimeConfig({ prefix: 'KNOWLEDGE_DESK', defaultName: 'knowledge-desk' }));
  const fetchFn = overrides.fetch || globalThis.fetch;
  const nowFn = overrides.now || Date.now;
  const db = overrides.db || createFirestoreClient({
    projectId: config.projectId,
    databaseId: config.dbName || 'knowledge-desk',
    fetch: fetchFn,
  });
  const defaultDb = overrides.defaultDb || createFirestoreClient({
    projectId: config.projectId,
    databaseId: '(default)',
    fetch: fetchFn,
  });
  const workspace = overrides.workspace || createWorkspaceClient({
    dwdSigner: config.dwdSigner,
    fetch: fetchFn,
    now: nowFn,
  });
  const storage = overrides.storage || createStorageClient({
    bucket: config.paracleteBucket,
    serviceAccount: config.serviceAccount,
    fetch: fetchFn,
  });
  const secrets = overrides.secrets || createSecretManagerClient({
    projectId: config.projectId,
    fetch: fetchFn,
  });
  return {
    addonKey: 'knowledge_desk',
    config,
    db,
    defaultDb,
    workspace,
    storage,
    secrets,
    fetch: fetchFn,
    now: nowFn,
  };
}
