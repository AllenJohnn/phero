export const PHERO_ERROR_CODES = {
  AUTH_EXPIRED: 'AUTH_EXPIRED',
  RATE_LIMITED: 'RATE_LIMITED',
  NETWORK: 'NETWORK',
  ENDPOINT_CHANGED: 'ENDPOINT_CHANGED',
  PARSE_FAILED: 'PARSE_FAILED',
  TIMEOUT: 'TIMEOUT',
  ABORTED: 'ABORTED',
  STORAGE_QUOTA: 'STORAGE_QUOTA',
  ATTACH_FAILED: 'ATTACH_FAILED'
};

export const PHERO_ERROR_MESSAGES = {
  [PHERO_ERROR_CODES.AUTH_EXPIRED]: 'Session expired. Sign in again on this tab, refresh, and retry.',
  [PHERO_ERROR_CODES.RATE_LIMITED]: 'Provider rate limit reached (429). Wait a moment and retry, or download as .md.',
  [PHERO_ERROR_CODES.NETWORK]: 'Network error interrupted the transfer. Check your connection and retry.',
  [PHERO_ERROR_CODES.ENDPOINT_CHANGED]: 'ChatGPT changed its internal API; use Import from export instead.',
  [PHERO_ERROR_CODES.PARSE_FAILED]: 'Could not parse the provider response. Try DOM capture or download as .md.',
  [PHERO_ERROR_CODES.TIMEOUT]: 'The operation timed out. Retry or download the .md file manually.',
  [PHERO_ERROR_CODES.ABORTED]: 'Capture was cancelled before completion.',
  [PHERO_ERROR_CODES.STORAGE_QUOTA]: 'Browser storage quota exceeded. Download the .md file instead.',
  [PHERO_ERROR_CODES.ATTACH_FAILED]: 'Could not attach the .md file automatically. Attach the downloaded file manually, then press Send.'
};

export class PheroError extends Error {
  constructor(code, message, options = {}) {
    const resolvedCode = PHERO_ERROR_MESSAGES[code] ? code : PHERO_ERROR_CODES.PARSE_FAILED;
    super(message || PHERO_ERROR_MESSAGES[resolvedCode]);
    this.name = 'PheroError';
    this.code = resolvedCode;
    this.userMessage = PHERO_ERROR_MESSAGES[resolvedCode];
    this.diagnostic = options.diagnostic || null;
    if (options.cause) this.cause = options.cause;
  }
}

export function toPheroError(err, fallbackCode = PHERO_ERROR_CODES.PARSE_FAILED) {
  if (err instanceof PheroError) return err;
  if (err?.name === 'AbortError') return new PheroError(PHERO_ERROR_CODES.ABORTED, err.message, { cause: err });
  if (err?.name === 'TimeoutError') return new PheroError(PHERO_ERROR_CODES.TIMEOUT, err.message, { cause: err });
  if (err?.quotaExceeded || err?.code === 'QUOTA_EXCEEDED' || err?.name === 'QuotaExceededError') {
    return new PheroError(PHERO_ERROR_CODES.STORAGE_QUOTA, err.message, { cause: err });
  }
  const msg = String(err?.message || err || '').toLowerCase();
  if (err?.status === 401 || err?.code === 'UNAUTHORIZED' || err?.code === 'AUTH_EXPIRED' || msg.includes('401') || msg.includes('logged out') || msg.includes('unauthorized')) {
    return new PheroError(PHERO_ERROR_CODES.AUTH_EXPIRED, err?.message, { cause: err });
  }
  if (err?.status === 429 || err?.code === 'RATE_LIMITED' || msg.includes('429') || msg.includes('rate limit')) {
    return new PheroError(PHERO_ERROR_CODES.RATE_LIMITED, err?.message, { cause: err });
  }
  if (err?.code === 'ENDPOINT_CHANGED' || err?.status === 404 || msg.includes('endpoint changed')) {
    return new PheroError(PHERO_ERROR_CODES.ENDPOINT_CHANGED, err?.message, { cause: err });
  }
  if (msg.includes('network') || msg.includes('failed to fetch') || err?.code === 'NETWORK_ERROR') {
    return new PheroError(PHERO_ERROR_CODES.NETWORK, err?.message, { cause: err });
  }
  if (msg.includes('timeout') || msg.includes('timed out')) {
    return new PheroError(PHERO_ERROR_CODES.TIMEOUT, err?.message, { cause: err });
  }
  if (msg.includes('attach')) {
    return new PheroError(PHERO_ERROR_CODES.ATTACH_FAILED, err?.message, { cause: err });
  }
  return new PheroError(fallbackCode, err instanceof Error ? err.message : String(err || ''), { cause: err });
}
