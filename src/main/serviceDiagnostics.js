

const CODE_REASON = Object.freeze({
  ENOTFOUND: 'dns', EAI_AGAIN: 'dns', EAI_FAIL: 'dns',
  CERT_HAS_EXPIRED: 'tls', CERT_NOT_YET_VALID: 'tls',
  DEPTH_ZERO_SELF_SIGNED_CERT: 'tls', SELF_SIGNED_CERT_IN_CHAIN: 'tls',
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: 'tls', UNABLE_TO_GET_ISSUER_CERT_LOCALLY: 'tls',
  ERR_TLS_CERT_ALTNAME_INVALID: 'tls', ERR_SSL_WRONG_VERSION_NUMBER: 'tls',
  ECONNREFUSED: 'connection', ECONNRESET: 'connection', EPIPE: 'connection',
  ENETUNREACH: 'connection', EHOSTUNREACH: 'connection', UND_ERR_SOCKET: 'connection',
  ETIMEDOUT: 'timeout', UND_ERR_CONNECT_TIMEOUT: 'timeout',
  UND_ERR_HEADERS_TIMEOUT: 'timeout', UND_ERR_BODY_TIMEOUT: 'timeout',
  ERR_NAME_NOT_RESOLVED: 'dns', ERR_DNS_TIMED_OUT: 'dns',
  ERR_CERT_AUTHORITY_INVALID: 'tls', ERR_CERT_COMMON_NAME_INVALID: 'tls',
  ERR_CERT_DATE_INVALID: 'tls', ERR_CERT_INVALID: 'tls',
  ERR_SSL_PROTOCOL_ERROR: 'tls', ERR_SSL_VERSION_OR_CIPHER_MISMATCH: 'tls',
  ERR_CONNECTION_REFUSED: 'connection', ERR_CONNECTION_RESET: 'connection',
  ERR_CONNECTION_CLOSED: 'connection', ERR_ADDRESS_UNREACHABLE: 'connection',
  ERR_INTERNET_DISCONNECTED: 'connection', ERR_NETWORK_CHANGED: 'connection',
  ERR_PROXY_CONNECTION_FAILED: 'connection', ERR_TUNNEL_CONNECTION_FAILED: 'connection',
  ERR_NO_SUPPORTED_PROXIES: 'connection', ERR_PROXY_AUTH_UNSUPPORTED: 'connection',
  ERR_CONNECTION_TIMED_OUT: 'timeout', ERR_TIMED_OUT: 'timeout', ERR_ABORTED: 'aborted',
});

function transportFailure(error, timedOut = false) {
  if (timedOut) return { reason: 'timeout' };
  const pending = [error], seen = new Set();

  for (let i = 0; pending.length && i < 12; i++) {
    const item = pending.shift();
    if (!item || typeof item !== 'object' || seen.has(item)) continue;
    seen.add(item);
    if (Object.hasOwn(CODE_REASON, item.code)) return { reason: CODE_REASON[item.code], code: item.code };

    const nativeCode = typeof item.message === 'string' && /^net::(ERR_[A-Z0-9_]+)$/.exec(item.message)?.[1];
    if (nativeCode && Object.hasOwn(CODE_REASON, nativeCode)) return { reason: CODE_REASON[nativeCode], code: nativeCode };
    if (item.cause) pending.push(item.cause);
    if (Array.isArray(item.errors)) pending.push(...item.errors.slice(0, 4));
  }
  return { reason: error?.name === 'AbortError' ? 'aborted' : 'network-unknown' };
}

function requestDiagnostic(endpoint, startedAt, fields) {
  return {
    endpoint, observedAt: Date.now(),
    elapsedMs: Math.min(120000, Math.max(0, Date.now() - startedAt)),
    ...fields,
  };
}

module.exports = { transportFailure, requestDiagnostic };
