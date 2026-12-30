import { CHATGPT_BACKOFF_DEFAULTS } from './api-constants.js';

export class ChatGPTApiError extends Error {
  constructor(message, { status = 0, code = 'API_ERROR', retryable = false } = {}) {
    super(message);
    this.name = 'ChatGPTApiError';
    this.status = status;
    this.code = code;
    this.retryable = retryable;
  }
}

export function parseRetryAfterMs(headerValue, nowMs = Date.now()) {
  if (!headerValue) return null;
  const trimmed = String(headerValue).trim();
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    const seconds = Number(trimmed);
    if (Number.isFinite(seconds) && seconds >= 0) {
      return Math.round(seconds * 1000);
    }
  }
  const parsedDate = Date.parse(trimmed);
  if (!Number.isNaN(parsedDate)) {
    return Math.max(0, parsedDate - nowMs);
  }
  return null;
}

export function computeBackoffDelayMs(attempt, {
  baseDelayMs = CHATGPT_BACKOFF_DEFAULTS.baseDelayMs,
  maxDelayMs = CHATGPT_BACKOFF_DEFAULTS.maxDelayMs,
  retryAfterHeader = null,
  randomFn = Math.random
} = {}) {
  const retryAfterMs = parseRetryAfterMs(retryAfterHeader);
  if (retryAfterMs !== null) {
    return Math.min(retryAfterMs, maxDelayMs);
  }
  const exp = baseDelayMs * Math.pow(2, attempt);
  const jitter = Math.round(randomFn() * baseDelayMs * 0.5);
  return Math.min(exp + jitter, maxDelayMs);
}

function defaultSleep(ms, signal) {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Fetch wrapper for ChatGPT API calls:
 * - Retries 429 and 5xx with exponential backoff + jitter (honouring Retry-After)
 * - Refreshes session token once on 401
 */
export async function fetchWithRetry(url, initFactory, options = {}) {
  const {
    fetchImpl = globalThis.fetch,
    maxRetries = CHATGPT_BACKOFF_DEFAULTS.maxRetries,
    baseDelayMs = CHATGPT_BACKOFF_DEFAULTS.baseDelayMs,
    maxDelayMs = CHATGPT_BACKOFF_DEFAULTS.maxDelayMs,
    sleepFn = defaultSleep,
    randomFn = Math.random,
    onUnauthorized = null,
    refreshOn403 = false,
    providerName = 'ChatGPT',
    signal
  } = options;

  let refreshedTokenOnce = false;
  let attempt = 0;

  while (true) {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    const init = typeof initFactory === 'function' ? await initFactory() : initFactory;
    const response = await fetchImpl(url, { ...init, signal });

    if (response.status === 401 || (refreshOn403 && response.status === 403)) {
      if (!refreshedTokenOnce && typeof onUnauthorized === 'function') {
        refreshedTokenOnce = true;
        const refreshed = await onUnauthorized(response.status);
        if (refreshed) {
          continue;
        }
      }
      throw new ChatGPTApiError(
        `${providerName} session unauthorized (${response.status}). Please make sure you are logged in and refresh the page.`,
        { status: response.status, code: 'AUTH_EXPIRED', retryable: false }
      );
    }

    if (response.status === 429 || (response.status >= 500 && response.status < 600)) {
      if (response.status === 429 && typeof options.onRateLimited === 'function') {
        try {
          options.onRateLimited({ attempt, status: 429 });
        } catch { /* ignore */ }
      }
      if (attempt < maxRetries) {
        const retryAfterHeader = response.headers?.get?.('Retry-After') ?? null;
        const delayMs = computeBackoffDelayMs(attempt, {
          baseDelayMs,
          maxDelayMs,
          retryAfterHeader,
          randomFn
        });
        attempt++;
        if (typeof options.onRetry === 'function') {
          try {
            options.onRetry({ attempt, maxRetries, status: response.status, delayMs });
          } catch { /* ignore */ }
        }
        await sleepFn(delayMs, signal);
        continue;
      }
      const code = response.status === 429 ? 'RATE_LIMITED' : 'SERVER_ERROR';
      const msg = response.status === 429
        ? `${providerName} rate limit exceeded (429). Wait a moment and try again.`
        : `${providerName} server error (${response.status}) after retries.`;
      throw new ChatGPTApiError(msg, { status: response.status, code, retryable: true });
    }

    return response;
  }
}
