// lib/kb/vanta-client.mjs: Read-only Vanta REST v1 API client using OAuth 2.0 Client Credentials.
// Exchanges one access token per client instance (respecting Vanta's single-active-token rule),
// iterates cursor pagination cleanly, and degrades gracefully on 403/404 for plan-gated endpoints.

export const VANTA_HOSTS = Object.freeze({
  commercial: 'https://api.vanta.com',
  gov: 'https://api.vanta-gov.com',
});

export function resolveVantaHost(region = 'commercial') {
  return String(region || '').trim().toLowerCase() === 'gov'
    ? VANTA_HOSTS.gov
    : VANTA_HOSTS.commercial;
}

/**
 * Exchanges Vanta OAuth client credentials for a short-lived Bearer access token.
 * Never includes `clientSecret` in thrown errors.
 */
export async function exchangeVantaToken({
  clientId,
  clientSecret,
  host = VANTA_HOSTS.commercial,
  scope = 'vanta-api.all:read',
  fetch = globalThis.fetch,
} = {}) {
  if (!clientId || !clientSecret) {
    throw Object.assign(new Error('Vanta clientId and clientSecret are required'), { status: 400 });
  }
  const res = await fetch(`${host}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: 'client_credentials',
      scope,
    }),
    signal: AbortSignal.timeout(12_000),
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok || !data?.access_token) {
    const detail = data?.error_description || data?.error || data?.message || `HTTP ${res.status}`;
    throw Object.assign(new Error(`Vanta authentication failed (${res.status}): ${detail}`), {
      status: res.status === 401 || res.status === 403 ? 401 : 502,
    });
  }
  return {
    accessToken: data.access_token,
    expiresIn: Number(data.expires_in) || 3600,
    scope: data.scope || scope,
  };
}

/**
 * Fetches cursor-paginated resources from `GET ${host}/v1${path}`.
 * Returns `{ ok: false, unavailable: true, status, items: [] }` on 403/404.
 */
export async function fetchVantaCollection({
  host = VANTA_HOSTS.commercial,
  accessToken,
  path,
  query = {},
  pageSize = 100,
  maxPages = 15,
  fetch = globalThis.fetch,
} = {}) {
  const items = [];
  let cursor = '';
  let page = 0;

  while (page < maxPages) {
    page += 1;
    const url = new URL(`${host}/v1${path}`);
    url.searchParams.set('pageSize', String(pageSize));
    if (cursor) url.searchParams.set('pageCursor', cursor);
    for (const [k, v] of Object.entries(query || {})) {
      if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
    }

    const res = await fetch(url.toString(), {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(15_000),
    });

    if (res.status === 403 || res.status === 404) {
      return { ok: false, unavailable: true, status: res.status, items: [] };
    }

    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }

    if (!res.ok) {
      const detail = data?.message || data?.error || `HTTP ${res.status}`;
      throw Object.assign(new Error(`Vanta GET ${path} failed (${res.status}): ${detail}`), {
        status: res.status >= 400 && res.status < 500 ? res.status : 502,
      });
    }

    const pageItems = Array.isArray(data?.results?.data)
      ? data.results.data
      : (Array.isArray(data?.data) ? data.data : []);
    items.push(...pageItems);

    const pageInfo = data?.results?.pageInfo || data?.pageInfo || {};
    if (!pageInfo?.hasNextPage || !pageInfo?.endCursor) break;
    if (pageInfo.endCursor === cursor) break;
    cursor = pageInfo.endCursor;
  }

  return { ok: true, unavailable: false, status: 200, items };
}

/**
 * Creates a read-only Vanta client that caches ONE OAuth token across calls in a single run.
 */
export function createVantaClient({
  clientId,
  clientSecret,
  region = 'commercial',
  scope = 'vanta-api.all:read',
  fetch = globalThis.fetch,
} = {}) {
  const host = resolveVantaHost(region);
  let tokenPromise = null;

  async function authenticate() {
    if (!tokenPromise) {
      tokenPromise = exchangeVantaToken({ clientId, clientSecret, host, scope, fetch });
    }
    return tokenPromise;
  }

  async function getList(path, opts = {}) {
    const auth = await authenticate();
    return fetchVantaCollection({
      host,
      accessToken: auth.accessToken,
      path,
      fetch,
      ...opts,
    });
  }

  async function getOne(path) {
    const auth = await authenticate();
    const res = await fetch(`${host}/v1${path}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${auth.accessToken}`,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(15_000),
    });
    if (res.status === 403 || res.status === 404) {
      return { ok: false, unavailable: true, status: res.status, item: null };
    }
    const text = await res.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    if (!res.ok) {
      const detail = data?.message || data?.error || `HTTP ${res.status}`;
      throw Object.assign(new Error(`Vanta GET ${path} failed (${res.status}): ${detail}`), {
        status: res.status >= 400 && res.status < 500 ? res.status : 502,
      });
    }
    const item = data?.result || data?.data || data || null;
    return { ok: true, unavailable: false, status: 200, item };
  }

  return {
    host,
    authenticate,
    listPolicies: (opts) => getList('/policies', opts),
    getPolicy: (policyId) => getOne(`/policies/${encodeURIComponent(String(policyId || ''))}`),
    listFrameworks: (opts) => getList('/frameworks', opts),
    listFrameworkControls: (frameworkId, opts) => getList(`/frameworks/${encodeURIComponent(String(frameworkId || ''))}/controls`, opts),
    listControls: (opts) => getList('/controls', opts),
    listVendors: (opts) => getList('/vendors', opts),
    listDocuments: (opts) => getList('/documents', opts),
    listTests: (opts) => getList('/tests', opts),
    listVulnerabilities: (opts) => getList('/vulnerabilities', opts),
    async probeStreams() {
      await authenticate();
      const [policies, frameworks, vendors, documents, tests] = await Promise.all([
        getList('/policies', { pageSize: 5, maxPages: 1 }),
        getList('/frameworks', { pageSize: 5, maxPages: 1 }),
        getList('/vendors', { pageSize: 5, maxPages: 1 }),
        getList('/documents', { pageSize: 5, maxPages: 1 }),
        getList('/tests', { pageSize: 5, maxPages: 1 }),
      ]);
      const summarize = (res) => ({
        available: Boolean(res.ok),
        unavailable: Boolean(res.unavailable),
        status: res.status,
        sampleCount: res.items.length,
      });
      return {
        ok: true,
        host,
        streams: {
          policies: summarize(policies),
          frameworks: summarize(frameworks),
          vendors: summarize(vendors),
          documents: summarize(documents),
          pulse: summarize(tests),
        },
      };
    },
  };
}
