// lib/desk-core/dwd-workspace.mjs: Read-only Domain-Wide Delegation Google Drive and
// metadata client via `paraclete-dwd@`. Never writes, edits, moves, or deletes Drive files.

import { getGcpAccessToken } from './firestore.mjs';

const IAM_CREDS = 'https://iamcredentials.googleapis.com/v1';
const OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const DRIVE_READ_SCOPE = ['https://www.googleapis.com/auth/drive.readonly'];
const DRIVE_FALLBACK_SCOPE = ['https://www.googleapis.com/auth/drive'];

const FOLDER_MIME = 'application/vnd.google-apps.folder';
const GOOGLE_DOC_MIME = 'application/vnd.google-apps.document';
const GOOGLE_SHEET_MIME = 'application/vnd.google-apps.spreadsheet';
const GOOGLE_SLIDES_MIME = 'application/vnd.google-apps.presentation';

const dwdCache = new Map();

export function extractDriveId(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  if (/^[A-Za-z0-9_-]{10,128}$/.test(s) && !/^https?:/i.test(s)) return s;
  const m = /\/(?:d|folders)\/([A-Za-z0-9_-]{10,128})|[?&]id=([A-Za-z0-9_-]{10,128})/.exec(s);
  return m ? (m[1] || m[2]) : null;
}

export function createWorkspaceClient({
  dwdSigner,
  getGcpToken = () => getGcpAccessToken(),
  fetch = globalThis.fetch,
  now = Date.now,
} = {}) {
  async function getDwdToken(subjectEmail, scopes) {
    if (!subjectEmail) throw new Error('Workspace mailbox is not configured in config/workspace_account');
    const scopeStr = [...scopes].sort().join(' ');
    const key = `${subjectEmail}|${scopeStr}`;
    const cached = dwdCache.get(key);
    if (cached && now() < cached.expiresAt - 90_000) return cached.token;

    const iat = Math.floor(now() / 1000);
    const claims = { iss: dwdSigner, sub: subjectEmail, scope: scopeStr, aud: OAUTH_TOKEN_URL, iat, exp: iat + 3600 };
    const gcpTok = await getGcpToken();
    const signRes = await fetch(
      `${IAM_CREDS}/projects/-/serviceAccounts/${encodeURIComponent(dwdSigner)}:signJwt`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${gcpTok}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ payload: JSON.stringify(claims) }),
        signal: AbortSignal.timeout(10_000),
      },
    );
    if (!signRes.ok) throw new Error(`DWD signJwt failed (${signRes.status}): ${await signRes.text()}`);
    const { signedJwt } = await signRes.json();

    const exRes = await fetch(OAUTH_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: signedJwt }).toString(),
      signal: AbortSignal.timeout(10_000),
    });
    if (!exRes.ok) throw new Error(`DWD OAuth exchange failed (${exRes.status}): ${await exRes.text()}`);
    const tok = await exRes.json();
    dwdCache.set(key, { token: tok.access_token, expiresAt: now() + (tok.expires_in || 3600) * 1000 });
    return tok.access_token;
  }

  async function driveToken(mailbox) {
    try {
      return await getDwdToken(mailbox, DRIVE_READ_SCOPE);
    } catch {
      return getDwdToken(mailbox, DRIVE_FALLBACK_SCOPE);
    }
  }

  async function driveFetch(mailbox, url, expect = 'json') {
    const token = await driveToken(mailbox);
    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(`Drive API failed (${res.status}): ${txt.slice(0, 300)}`);
    }
    return expect === 'text' ? res.text() : res.json();
  }

  return {
    extractDriveId,

    getDriveFileMeta: async (mailbox, target) => {
      const id = extractDriveId(target);
      if (!id) throw new Error(`Invalid Drive link or id: ${target}`);
      return driveFetch(
        mailbox,
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?supportsAllDrives=true&fields=id,name,mimeType,modifiedTime,webViewLink,owners(emailAddress,displayName),shortcutDetails(targetId,targetMimeType)`,
      );
    },

    listDriveFolder: async (mailbox, folderTarget) => {
      const folderId = extractDriveId(folderTarget);
      if (!folderId) throw new Error(`Invalid Drive folder link or id: ${folderTarget}`);
      const q = `trashed = false and '${folderId.replace(/'/g, "\\'")}' in parents`;
      const data = await driveFetch(
        mailbox,
        `https://www.googleapis.com/drive/v3/files?supportsAllDrives=true&includeItemsFromAllDrives=true&corpora=allDrives&pageSize=200&q=${encodeURIComponent(q)}&fields=${encodeURIComponent('files(id,name,mimeType,modifiedTime,webViewLink,owners(emailAddress,displayName),shortcutDetails(targetId,targetMimeType))')}`,
      );
      return Array.isArray(data?.files) ? data.files : [];
    },

    exportDriveFileText: async (mailbox, fileMeta) => {
      if (!fileMeta?.id || fileMeta.mimeType === FOLDER_MIME) return null;
      let exportMime = '';
      let kind = 'drive_file';
      if (fileMeta.mimeType === GOOGLE_DOC_MIME) {
        exportMime = 'text/markdown';
        kind = 'drive_doc';
      } else if (fileMeta.mimeType === GOOGLE_SHEET_MIME) {
        exportMime = 'text/csv';
        kind = 'drive_sheet';
      } else if (fileMeta.mimeType === GOOGLE_SLIDES_MIME) {
        exportMime = 'text/plain';
        kind = 'drive_slides';
      } else if (/^(text\/|application\/json)/.test(fileMeta.mimeType || '') || /\.(md|txt|csv|json)$/i.test(fileMeta.name || '')) {
        const text = await driveFetch(
          mailbox,
          `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileMeta.id)}?supportsAllDrives=true&alt=media`,
          'text',
        );
        return { kind: 'drive_file', text };
      } else {
        return null;
      }
      const text = await driveFetch(
        mailbox,
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileMeta.id)}/export?mimeType=${encodeURIComponent(exportMime)}`,
        'text',
      );
      return { kind, text };
    },
  };
}
