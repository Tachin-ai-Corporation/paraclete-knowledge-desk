// sim/workspace-seeder.mjs: Deterministic DWD Drive fixture seeder & cleanup helper for
// Knowledge Desk Wave 1-3 live simulations (tagged `[SIM]` and isolated to a simulation folder).

export async function ensureKnowledgeSimFixtures({ gcpToken, projectId, workspaceAccount, fetch = globalThis.fetch }) {
  const dwdSa = `paraclete-dwd@${projectId}.iam.gserviceaccount.com`;
  const iat = Math.floor(Date.now() / 1000);
  const claims = {
    iss: dwdSa,
    sub: workspaceAccount,
    scope: 'https://www.googleapis.com/auth/drive',
    aud: 'https://oauth2.googleapis.com/token',
    iat,
    exp: iat + 3600,
  };
  const signRes = await fetch(
    `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${encodeURIComponent(dwdSa)}:signJwt`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${gcpToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ payload: JSON.stringify(claims) }),
    },
  );
  if (!signRes.ok) throw new Error(`DWD signJwt failed (${signRes.status}): ${await signRes.text()}`);
  const { signedJwt } = await signRes.json();
  const tokRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: signedJwt }).toString(),
  });
  if (!tokRes.ok) throw new Error(`DWD token exchange failed (${tokRes.status}): ${await tokRes.text()}`);
  const { access_token: driveToken } = await tokRes.json();

  const createFile = async (meta, content = '', mimeType = 'text/plain') => {
    if (!content) {
      const r = await fetch('https://www.googleapis.com/drive/v3/files?fields=id,name,mimeType,webViewLink', {
        method: 'POST',
        headers: { Authorization: `Bearer ${driveToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(meta),
      });
      if (!r.ok) throw new Error(`Drive create failed (${r.status}): ${await r.text()}`);
      return r.json();
    }
    const boundary = `sim_${Date.now()}`;
    const multipart = [
      `--${boundary}`,
      'Content-Type: application/json; charset=UTF-8',
      '',
      JSON.stringify(meta),
      `--${boundary}`,
      `Content-Type: ${mimeType}`,
      '',
      content,
      `--${boundary}--`,
    ].join('\r\n');
    const r = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,webViewLink', {
      method: 'POST',
      headers: { Authorization: `Bearer ${driveToken}`, 'Content-Type': `multipart/related; boundary=${boundary}` },
      body: multipart,
    });
    if (!r.ok) throw new Error(`Drive upload failed (${r.status}): ${await r.text()}`);
    return r.json();
  };

  const folder = await createFile({ name: '[SIM] Knowledge Desk Fixture Folder', mimeType: 'application/vnd.google-apps.folder' });
  const productDoc = await createFile(
    { name: '[SIM] Product Architecture Spec', mimeType: 'application/vnd.google-apps.document', parents: [folder.id] },
    '# [SIM] Product Architecture\n\n## Data Residency\nProduction customer data is stored in us-central1.\n\n## Backup Retention\nProduction backups purge within 30 days of deletion.',
    'text/markdown',
  );
  const securityDoc = await createFile(
    { name: '[SIM] Security Posture Summary', mimeType: 'application/vnd.google-apps.document', parents: [folder.id] },
    '# [SIM] Security Posture\n\n## Incident Notification SLA\nConfirmed security incidents are reported to customers within 48 hours of confirmation.',
    'text/markdown',
  );

  return { driveToken, folder, productDoc, securityDoc };
}

export async function cleanupDriveFixtures({ gcpToken, projectId, workspaceAccount, fetch = globalThis.fetch }) {
  try {
    const dwdSa = `paraclete-dwd@${projectId}.iam.gserviceaccount.com`;
    const iat = Math.floor(Date.now() / 1000);
    const claims = { iss: dwdSa, sub: workspaceAccount, scope: 'https://www.googleapis.com/auth/drive', aud: 'https://oauth2.googleapis.com/token', iat, exp: iat + 3600 };
    const signRes = await fetch(
      `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${encodeURIComponent(dwdSa)}:signJwt`,
      { method: 'POST', headers: { Authorization: `Bearer ${gcpToken}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ payload: JSON.stringify(claims) }) },
    );
    if (!signRes.ok) return { skipped: true, reason: 'DWD not authorized' };
    const { signedJwt } = await signRes.json();
    const tokRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: signedJwt }).toString(),
    });
    if (!tokRes.ok) return { skipped: true, reason: 'DWD exchange failed' };
    const { access_token: driveToken } = await tokRes.json();
    const q = encodeURIComponent("trashed = false and name contains '[SIM]'");
    const listRes = await fetch(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name)`, {
      headers: { Authorization: `Bearer ${driveToken}` },
    });
    const list = await listRes.json();
    let deleted = 0;
    for (const f of list.files || []) {
      await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(f.id)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${driveToken}` },
      }).catch(() => {});
      deleted += 1;
    }
    return { ok: true, deleted };
  } catch (err) {
    return { skipped: true, reason: err.message };
  }
}
