// Client for the aMule Web REST API (amuleapi).

const CHUNK_SIZE = 200;

/** Connection settings for a user who has not configured aMule Web yet. */
export const DEFAULT_AMULE = { url: '', password: '' };

/**
 * Failure while talking to aMule Web. `status` is the HTTP status (0 when no response
 * was received) and `code` is the server error code, or one of `not_configured`,
 * `signed_out`, `network` and `bad_response`.
 */
export class AmuleError extends Error {
  constructor(status, code, message) {
    super(message || code);
    this.name = 'AmuleError';
    this.status = status;
    this.code = code;
  }
}

/** Returns the API root for an aMule Web address, or `null` if it is not an http(s) URL. */
export function apiBase(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}/api/v1`;
}

/** Exchanges the aMule Web password for an API token. */
export async function login(base, password, fetchImpl = fetch) {
  const { response, body } = await postJson(`${base}/auth/login?include_token=true`, { password }, {}, fetchImpl);
  if (!response.ok || !body.token) throw errorFrom(response, body);
  return body.token;
}

/** Queues ed2k links for download and returns one result per link, as reported by the server. */
export async function addLinks(base, token, links, fetchImpl = fetch) {
  const headers = { Authorization: `Bearer ${token}` };
  const results = [];
  for (let start = 0; start < links.length; start += CHUNK_SIZE) {
    const chunk = links.slice(start, start + CHUNK_SIZE);
    const { response, body } = await postJson(`${base}/downloads`, { links: chunk }, headers, fetchImpl);
    if (!Array.isArray(body.results)) throw errorFrom(response, body);
    results.push(...body.results);
  }
  return results;
}

/**
 * Counts the outcome of `addLinks`. `doneIds` are the links aMule now has, either
 * queued by this call or already shared.
 */
export function summarize(results) {
  const summary = { added: 0, alreadyShared: 0, failed: [], doneIds: [] };
  for (const { id, ok, error } of results) {
    if (ok) summary.added += 1;
    else if (error?.code === 'already_shared') summary.alreadyShared += 1;
    else {
      summary.failed.push({ id, message: error?.message || error?.code || 'link refused' });
      continue;
    }
    summary.doneIds.push(id);
  }
  return summary;
}

/**
 * Sends links to the aMule Web at `url` and returns the `summarize` output. The token
 * from `getSessionToken(base)` is preferred; `password` is used when there is no
 * session or the session has expired.
 */
export async function sendLinks({ url, password, links, getSessionToken, fetchImpl = fetch }) {
  const base = apiBase(url);
  if (!base) throw new AmuleError(0, 'not_configured', 'aMule Web address is missing or invalid');

  const sessionToken = await getSessionToken(base);
  const token = sessionToken || (password && await login(base, password, fetchImpl));
  if (!token) throw new AmuleError(401, 'signed_out', 'Not signed in to aMule Web');

  try {
    return summarize(await addLinks(base, token, links, fetchImpl));
  } catch (error) {
    const sessionExpired = error.status === 401 && sessionToken && password;
    if (!sessionExpired) throw error;
    const fresh = await login(base, password, fetchImpl);
    return summarize(await addLinks(base, fresh, links, fetchImpl));
  }
}

async function postJson(url, payload, headers, fetchImpl) {
  let response;
  try {
    response = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(payload),
      credentials: 'omit',
    });
  } catch (error) {
    throw new AmuleError(0, 'network', error.message);
  }
  const body = await response.json().catch(() => null);
  return { response, body: body || {} };
}

function errorFrom(response, body) {
  const code = body.error?.code || 'bad_response';
  const message = body.error?.message || `unexpected response (HTTP ${response.status})`;
  return new AmuleError(response.status, code, message);
}
