import {
  CHATGPT_API_ENDPOINTS,
  CHATGPT_API_QUERY_PARAMS,
  CHATGPT_PAGE_INFO_FIELDS,
  CHATGPT_MAX_PAGES,
  extractChatGPTConversationId
} from './api-constants.js';
import { fetchWithRetry, ChatGPTApiError } from './api-backoff.js';
import { parseLegacyMappingPayload, parseFlatMessagesPayload } from './api-parsers.js';
import { validateChatGPTChain } from './api-validator.js';
import { Logger } from '../../shared/logger.js';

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

function buildV2Url(origin, conversationId, beforeCursor = null) {
  const url = new URL(`${origin}${CHATGPT_API_ENDPOINTS.CONVERSATIONS_V2(conversationId)}`);
  url.searchParams.set(
    CHATGPT_API_QUERY_PARAMS.INCLUDE_HAS_VERSIONS_KEY,
    CHATGPT_API_QUERY_PARAMS.INCLUDE_HAS_VERSIONS_VALUE
  );
  url.searchParams.set(
    CHATGPT_API_QUERY_PARAMS.NUM_TURNS_KEY,
    CHATGPT_API_QUERY_PARAMS.NUM_TURNS_VALUE
  );
  if (beforeCursor) {
    url.searchParams.set(CHATGPT_API_QUERY_PARAMS.BEFORE_CURSOR_KEY, beforeCursor);
  }
  return url.toString();
}

function dedupeRawMessagesOldestFirst(pagesOldestToNewest) {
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

export async function fetchChatGPTConversationViaApi(pageUrl, options = {}) {
  const startTime = Date.now();
  const {
    fetchImpl = globalThis.fetch,
    onProgress,
    signal,
    maxPages = CHATGPT_MAX_PAGES,
    sleepFn
  } = options;

  const conversationId = extractChatGPTConversationId(pageUrl);
  if (!conversationId) {
    return { ok: false, code: 'NO_CONVERSATION_ID', reason: 'No ChatGPT conversation ID in URL.' };
  }

  let origin = 'https://chatgpt.com';
  try {
    origin = new URL(String(pageUrl)).origin;
  } catch {}

  let accessToken = await fetchChatGPTSessionToken({ origin, fetchImpl, signal });
  if (!accessToken) {
    return {
      ok: false,
      loggedOut: true,
      code: 'LOGGED_OUT',
      reason: 'ChatGPT session token unavailable; you may be logged out.'
    };
  }

  const refreshToken = async () => {
    const fresh = await fetchChatGPTSessionToken({ origin, fetchImpl, signal });
    if (fresh) {
      accessToken = fresh;
      return true;
    }
    return false;
  };

  const makeAuthInit = () => ({
    method: 'GET',
    credentials: 'include',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json'
    }
  });

  const retryOpts = {
    fetchImpl,
    signal,
    sleepFn,
    onUnauthorized: refreshToken
  };

  try {
    let firstRes = await fetchWithRetry(buildV2Url(origin, conversationId), makeAuthInit, retryOpts);

    if (firstRes.status === 404 || firstRes.status === 405) {
      Logger.info('ChatGPT v2 endpoint returned ' + firstRes.status + ', falling back to legacy endpoint');
      firstRes = await fetchWithRetry(
        `${origin}${CHATGPT_API_ENDPOINTS.CONVERSATION_LEGACY(conversationId)}`,
        makeAuthInit,
        retryOpts
      );
    }

    if (!firstRes.ok) {
      return {
        ok: false,
        code: `HTTP_${firstRes.status}`,
        status: firstRes.status,
        reason: `ChatGPT API responded with HTTP ${firstRes.status}.`
      };
    }

    const firstData = await firstRes.json();

    // Shape A: Legacy mapping + current_node
    if (firstData && firstData.mapping && firstData.current_node) {
      const parsed = parseLegacyMappingPayload(firstData);
      const validation = validateChatGPTChain({
        rawChain: parsed.rawChain,
        hasPreviousPage: null,
        currentNode: firstData.current_node
      });
      onProgress?.({
        messagesCaptured: parsed.messages.length,
        method: 'API',
        elapsed: Date.now() - startTime
      });
      return {
        ok: true,
        conversationId: firstData.conversation_id || conversationId,
        title: parsed.title,
        messages: parsed.messages,
        completeness: validation.completeness,
        warnings: validation.warnings,
        branchCount: parsed.branchCount,
        method: 'API',
        firstMessageId: parsed.messages[0]?.id ?? null
      };
    }

    // Shape B: Flat messages[] + page_info + current_node
    if (firstData && Array.isArray(firstData.messages)) {
      const pagesNewestToOldest = [firstData.messages];
      const pageInfoField = CHATGPT_PAGE_INFO_FIELDS.CONTAINER;
      const hasPrevField = CHATGPT_PAGE_INFO_FIELDS.HAS_PREVIOUS_PAGE;
      const cursorField = CHATGPT_PAGE_INFO_FIELDS.START_CURSOR;

      let pageInfo = firstData[pageInfoField] || {};
      let hasPreviousPage = Boolean(pageInfo[hasPrevField]);
      let cursor = pageInfo[cursorField] || null;
      const currentNode = firstData.current_node || firstData.messages.at(-1)?.id || null;
      const hasVersions = Boolean(firstData.has_versions);
      const title = firstData.title || 'ChatGPT Conversation';

      const seenCursors = new Set();
      let pageCount = 1;
      let hitPageCap = false;
      const extraWarnings = [];

      onProgress?.({
        messagesCaptured: firstData.messages.length,
        method: 'API',
        elapsed: Date.now() - startTime
      });

      while (hasPreviousPage && cursor) {
        if (pageCount >= maxPages) {
          hitPageCap = true;
          break;
        }
        if (seenCursors.has(cursor)) {
          extraWarnings.push('Pagination cursor repeated; stopped early.');
          break;
        }
        seenCursors.add(cursor);

        const nextRes = await fetchWithRetry(
          buildV2Url(origin, conversationId, cursor),
          makeAuthInit,
          retryOpts
        );
        if (!nextRes.ok) {
          extraWarnings.push(`Pagination stopped at HTTP ${nextRes.status}.`);
          break;
        }

        const nextData = await nextRes.json();
        pageCount++;

        if (nextData && Array.isArray(nextData.messages)) {
          pagesNewestToOldest.push(nextData.messages);
        } else {
          extraWarnings.push('Unexpected page payload during pagination.');
          break;
        }

        const nextPageInfo = nextData[pageInfoField] || {};
        hasPreviousPage = Boolean(nextPageInfo[hasPrevField]);
        cursor = nextPageInfo[cursorField] || null;

        const runningTotal = pagesNewestToOldest.reduce((sum, p) => sum + (p?.length || 0), 0);
        onProgress?.({
          messagesCaptured: runningTotal,
          method: 'API',
          elapsed: Date.now() - startTime
        });
      }

      if (hasPreviousPage && !cursor && !hitPageCap) {
        extraWarnings.push('API indicated previous page without a start_cursor.');
      }

      const pagesOldestToNewest = pagesNewestToOldest.slice().reverse();
      const orderedRaw = dedupeRawMessagesOldestFirst(pagesOldestToNewest);
      const parsed = parseFlatMessagesPayload(orderedRaw, {
        currentNode,
        hasVersions,
        title
      });
      const validation = validateChatGPTChain({
        rawChain: parsed.rawChain,
        hasPreviousPage,
        currentNode,
        hitPageCap
      });

      const allWarnings = [...extraWarnings, ...validation.warnings];
      const completeness = allWarnings.length > 0 ? 'PARTIAL' : validation.completeness;

      return {
        ok: true,
        conversationId: firstData.conversation_id || conversationId,
        title: parsed.title,
        messages: parsed.messages,
        completeness,
        warnings: allWarnings,
        branchCount: parsed.branchCount,
        method: 'API',
        firstMessageId: parsed.messages[0]?.id ?? null
      };
    }

    return {
      ok: false,
      code: 'UNRECOGNIZED_SHAPE',
      reason: 'ChatGPT API response did not match expected messages or mapping shape.'
    };
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    if (err instanceof ChatGPTApiError) {
      return {
        ok: false,
        code: err.code,
        status: err.status,
        loggedOut: err.status === 401,
        reason: err.message
      };
    }
    return {
      ok: false,
      code: 'NETWORK_ERROR',
      reason: err instanceof Error ? err.message : 'ChatGPT API network error.'
    };
  }
}
