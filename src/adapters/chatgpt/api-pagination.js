export const CURSOR_PARAM_CANDIDATES = ['before', 'cursor', 'page_token', 'offset'];
export const CURSOR_PARAM_STORAGE_KEY = 'phero_chatgpt_cursor_param';
const CURSOR_KEY_REGEX = /(start|prev|previous|before).*(cursor|token|id)/i;

function isNonEmptyCursorValue(val) {
  if (typeof val === 'string') return val.trim().length > 0;
  if (typeof val === 'number') return Number.isFinite(val);
  return false;
}

export function isUrlLike(val) {
  if (typeof val !== 'string') return false;
  const trimmed = val.trim();
  return /^https?:\/\//i.test(trimmed) || trimmed.startsWith('/');
}

export function resolveSameOriginUrl(rawUrl, origin) {
  if (!isUrlLike(rawUrl)) return null;
  try {
    const resolved = new URL(rawUrl.trim(), origin);
    if (resolved.origin !== origin) return null;
    return resolved.toString();
  } catch {
    return null;
  }
}

function findMatchingCursorInObject(obj, preferredKeys = []) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
  for (const key of preferredKeys) {
    if (isNonEmptyCursorValue(obj[key])) {
      return { key, value: String(obj[key]).trim() };
    }
  }
  for (const [key, val] of Object.entries(obj)) {
    if (CURSOR_KEY_REGEX.test(key) && isNonEmptyCursorValue(val)) {
      return { key, value: String(val).trim() };
    }
  }
  return null;
}

function findCursorUrl(data, origin) {
  const candidates = [
    data?.links?.previous,
    data?.links?.prev,
    data?.page_info?.links?.previous,
    data?.page_info?.links?.prev,
    data?.previous,
    data?.prev,
    data?.page_info?.previous,
    data?.page_info?.prev,
    data?.links?.next,
    data?.page_info?.links?.next,
    data?.next,
    data?.page_info?.next
  ];
  for (const raw of candidates) {
    const resolved = resolveSameOriginUrl(raw, origin);
    if (resolved) return resolved;
  }
  return null;
}

/**
 * Extracts tri-state pagination state (`hasPreviousPage`: true | false | undefined,
 * `cursor`, `cursorUrl`, optional `reason`) from standard or renamed ChatGPT
 * conversation API responses. Never coerces unknown pagination state to `false`.
 */
export function discoverPaginationInfo(data, origin = 'https://chatgpt.com') {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return {
      hasPreviousPage: undefined,
      cursor: null,
      cursorUrl: null,
      reason: 'EMPTY_OR_MALFORMED_RESPONSE'
    };
  }

  const pageInfo = data.page_info && typeof data.page_info === 'object' && !Array.isArray(data.page_info)
    ? data.page_info
    : null;

  let hasPreviousPage;
  const boolCandidates = [
    pageInfo?.has_previous_page,
    pageInfo?.has_prev_page,
    pageInfo?.has_more,
    data.has_previous_page,
    data.has_prev_page,
    data.has_more
  ];
  for (const b of boolCandidates) {
    if (typeof b === 'boolean') {
      hasPreviousPage = b;
      break;
    }
  }

  const fromPageInfo = findMatchingCursorInObject(pageInfo, ['start_cursor', 'prev_cursor', 'previous_cursor']);
  const fromTopLevel = findMatchingCursorInObject(data, ['start_cursor', 'prev_cursor', 'previous_cursor', 'before_cursor']);
  const matched = fromPageInfo || fromTopLevel;

  let cursor = matched ? matched.value : null;
  let cursorUrl = findCursorUrl(data, origin);

  if (cursor && isUrlLike(cursor)) {
    const resolved = resolveSameOriginUrl(cursor, origin);
    if (resolved && !cursorUrl) {
      cursorUrl = resolved;
    }
    cursor = null;
  }

  if (hasPreviousPage === undefined && (cursor || cursorUrl)) {
    hasPreviousPage = true;
  }

  const result = {
    hasPreviousPage,
    cursor,
    cursorUrl
  };
  if (hasPreviousPage === undefined) {
    result.reason = 'MISSING_PAGINATION_FLAG';
  }
  return result;
}

export function buildOrderedParamCandidates(cachedParam = null) {
  if (cachedParam && CURSOR_PARAM_CANDIDATES.includes(cachedParam)) {
    return [cachedParam, ...CURSOR_PARAM_CANDIDATES.filter(p => p !== cachedParam)];
  }
  return [...CURSOR_PARAM_CANDIDATES];
}

export async function getCachedCursorParam() {
  try {
    const storage = typeof chrome !== 'undefined' ? chrome.storage?.local : null;
    if (!storage) return null;
    const res = await storage.get(CURSOR_PARAM_STORAGE_KEY);
    const val = res?.[CURSOR_PARAM_STORAGE_KEY];
    return typeof val === 'string' && CURSOR_PARAM_CANDIDATES.includes(val) ? val : null;
  } catch {
    return null;
  }
}

export async function setCachedCursorParam(paramName) {
  if (!paramName || !CURSOR_PARAM_CANDIDATES.includes(paramName)) return;
  try {
    const storage = typeof chrome !== 'undefined' ? chrome.storage?.local : null;
    await storage?.set?.({ [CURSOR_PARAM_STORAGE_KEY]: paramName });
  } catch { /* ignore */ }
}

export async function clearCachedCursorParam() {
  try {
    const storage = typeof chrome !== 'undefined' ? chrome.storage?.local : null;
    await storage?.remove?.(CURSOR_PARAM_STORAGE_KEY);
  } catch { /* ignore */ }
}
