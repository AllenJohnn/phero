import {
  CHATGPT_API_ENDPOINTS,
  CHATGPT_API_QUERY_PARAMS
} from './api-constants.js';
import { REASON_CODES } from '../../core/capture/role-counts.js';

export async function fetchChatGPTSessionToken({
  origin = 'https://chatgpt.com',
  fetchImpl = globalThis.fetch,
  signal
} = {}) {
  try {
    const res = await fetchImpl(`${origin}${CHATGPT_API_ENDPOINTS.SESSION}`, {
      method: 'GET',
      credentials: 'include',
      signal
    });
    if (!res || !res.ok) {
      return null;
    }
    const data = await res.json();
    const token = typeof data?.accessToken === 'string' && data.accessToken.trim() ? data.accessToken : null;
    return token;
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    return null;
  }
}

export function buildV2Url(origin, conversationId, cursorParamName = CHATGPT_API_QUERY_PARAMS.BEFORE_CURSOR_KEY, cursorValue = null) {
  const url = new URL(`${origin}${CHATGPT_API_ENDPOINTS.CONVERSATIONS_V2(conversationId)}`);
  url.searchParams.set(
    CHATGPT_API_QUERY_PARAMS.INCLUDE_HAS_VERSIONS_KEY,
    CHATGPT_API_QUERY_PARAMS.INCLUDE_HAS_VERSIONS_VALUE
  );
  url.searchParams.set(
    CHATGPT_API_QUERY_PARAMS.NUM_TURNS_KEY,
    CHATGPT_API_QUERY_PARAMS.NUM_TURNS_VALUE
  );
  if (cursorValue !== null && cursorValue !== undefined && cursorValue !== '') {
    url.searchParams.set(cursorParamName, String(cursorValue));
  }
  return url.toString();
}

export function dedupeRawMessagesOldestFirst(pagesOldestToNewest) {
  const seenIds = new Set();
  const ordered = [];
  for (const pageMsgs of pagesOldestToNewest) {
    if (!Array.isArray(pageMsgs)) continue;
    for (const msg of pageMsgs) {
      if (!msg?.id) continue;
      if (seenIds.has(msg.id)) continue;
      seenIds.add(msg.id);
      ordered.push(msg);
    }
  }
  return ordered;
}

const SHARED_TEXT_ENCODER = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;

export function estimateByteLength(obj) {
  try {
    const str = JSON.stringify(obj);
    return SHARED_TEXT_ENCODER ? SHARED_TEXT_ENCODER.encode(str).byteLength : str.length;
  } catch {
    return 0;
  }
}

export function normalizeStopReasonCode(err) {
  if (!err) return REASON_CODES.NETWORK_ERROR;
  if (err.code === 'AUTH_EXPIRED' || err.code === 'UNAUTHORIZED' || err.status === 401 || err.status === 403) return REASON_CODES.AUTH_EXPIRED;
  if (err.code === 'RATE_LIMITED' || err.status === 429) return 'RATE_LIMITED';
  if (err.code === 'SERVER_ERROR' || (err.status >= 500 && err.status < 600)) return 'SERVER_ERROR';
  return REASON_CODES.NETWORK_ERROR;
}

export function defaultAbortableSleep(ms, signal) {
  if (!ms || ms <= 0) return Promise.resolve();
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

export function getCursorState({ cursor, cursorUrl, repeatedCursor, unresolvedCursor }) {
  if (repeatedCursor) return 'repeated';
  if (unresolvedCursor) return 'missing';
  if (cursorUrl) return 'url_cursor';
  if (cursor) return 'has_cursor';
  return 'none';
}
