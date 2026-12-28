import { DEFAULT_BASE_URL, USER_AGENT } from './constants.mjs';

const ALLOWED_LOCAL_HTTP_HOSTS = new Set(['127.0.0.1', 'localhost']);

/**
 * Validate and normalize the SkedSwift base URL.
 * Rejects non-HTTPS URLs except literal http://127.0.0.1 and http://localhost
 * for local testing, and rejects embedded credentials.
 * @param {string | undefined} rawUrl
 * @returns {string}
 */
export function validateBaseUrl(rawUrl) {
  const input = rawUrl === undefined || rawUrl === '' ? DEFAULT_BASE_URL : String(rawUrl).trim();
  let parsed;
  try {
    parsed = new URL(input);
  } catch {
    throw new Error(`Invalid --base-url "${input}". Expected an HTTPS URL (or loopback HTTP for local testing).`);
  }
  if (parsed.username || parsed.password) {
    throw new Error('Embedded credentials in --base-url are not allowed.');
  }
  if (parsed.search || parsed.hash) {
    throw new Error('--base-url must not include query parameters or fragments.');
  }
  if (parsed.protocol === 'https:') {
    // Allowed
  } else if (parsed.protocol === 'http:' && ALLOWED_LOCAL_HTTP_HOSTS.has(parsed.hostname)) {
    // Allowed strictly for literal 127.0.0.1 / localhost testing
  } else {
    throw new Error(
      `Refusing insecure base URL "${input}". Only https:// is allowed, except literal http://127.0.0.1 or http://localhost for local testing.`,
    );
  }
  return parsed.toString().replace(/\/+$/, '');
}

/**
 * Guarded fetch wrapper: disables redirects, enforces timeout, and blocks
 * accidental Authorization/Cookie headers unless explicitly opted in.
 * Public CLI commands never opt in.
 * @param {string} url
 * @param {RequestInit & { timeoutMs?: number, allowAuthHeader?: boolean }} [options]
 * @returns {Promise<Response>}
 */
export async function safeFetch(url, options = {}) {
  const { timeoutMs = 10_000, allowAuthHeader = false, headers: rawHeaders, ...rest } = options;
  const headers = new Headers(rawHeaders ?? {});
  if (!allowAuthHeader) {
    if (headers.has('authorization') || headers.has('cookie')) {
      throw new Error('Refusing to send Authorization or Cookie headers on a public SkedSwift endpoint.');
    }
  }
  if (!headers.has('user-agent')) {
    headers.set('user-agent', USER_AGENT);
  }
  return fetch(url, {
    ...rest,
    headers,
    redirect: 'error',
    signal: AbortSignal.timeout(timeoutMs),
  });
}

/**
 * Parse a Retry-After header value in integer seconds.
 * @param {string | null} rawHeader
 * @returns {number}
 */
export function parseRetryAfterSeconds(rawHeader) {
  if (!rawHeader) return 1;
  const trimmed = rawHeader.trim();
  if (/^\d+$/.test(trimmed)) {
    const parsed = Number.parseInt(trimmed, 10);
    return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 1;
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    return Math.max(0, Math.ceil((dateMs - Date.now()) / 1000));
  }
  return 1;
}
