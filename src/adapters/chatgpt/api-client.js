import {
  CHATGPT_API_ENDPOINTS,
  CHATGPT_API_QUERY_PARAMS,
  CHATGPT_MAX_PAGES,
  extractChatGPTConversationId
} from './api-constants.js';
import { fetchWithRetry, ChatGPTApiError } from './api-backoff.js';
import { parseLegacyMappingPayload, parseFlatMessagesPayload } from './api-parsers.js';
import { validateChatGPTChain } from './api-validator.js';
import {
  discoverPaginationInfo,
  buildOrderedParamCandidates,
  getCachedCursorParam,
  setCachedCursorParam,
  clearCachedCursorParam
} from './api-pagination.js';
import { Logger } from '../../shared/logger.js';
import { recordSanitizedApiSample } from '../../shared/sample-sanitizer.js';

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

function buildV2Url(origin, conversationId, cursorParamName = CHATGPT_API_QUERY_PARAMS.BEFORE_CURSOR_KEY, cursorValue = null) {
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
    if (process.env.NODE_ENV !== 'production') {
      recordSanitizedApiSample('chatgpt', firstData);
    }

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

    // Shape B: Flat messages[] + pagination metadata + current_node
    if (firstData && Array.isArray(firstData.messages)) {
      const pagesNewestToOldest = [firstData.messages];
      const seenMessageIds = new Set();
      for (const m of firstData.messages) {
        if (m?.id) seenMessageIds.add(m.id);
      }

      let { hasPreviousPage, cursor, cursorUrl } = discoverPaginationInfo(firstData, origin);
      const currentNode = firstData.current_node || firstData.messages.at(-1)?.id || null;
      const hasVersions = Boolean(firstData.has_versions);
      const title = firstData.title || 'ChatGPT Conversation';

      const seenCursors = new Set();
      const cachedParam = await getCachedCursorParam();
      let lockedParam = null;
      let pageCount = 1;
      let hitPageCap = false;
      let unresolvedReason = null;
      const extraWarnings = [];

      const hasUnseenMessages = data =>
        Array.isArray(data?.messages) && data.messages.some(m => m?.id && !seenMessageIds.has(m.id));

      onProgress?.({
        messagesCaptured: firstData.messages.length,
        method: 'API',
        elapsed: Date.now() - startTime
      });

      while (hasPreviousPage) {
        if (signal?.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }
        if (typeof options.getCurrentUrl === 'function') {
          const liveId = extractChatGPTConversationId(options.getCurrentUrl());
          if (liveId !== conversationId) {
            throw new ChatGPTApiError(
              'ChatGPT conversation changed mid-capture; capture aborted to avoid mixing conversations.',
              { code: 'CONVERSATION_CHANGED' }
            );
          }
        }
        if (!cursor && !cursorUrl) {
          unresolvedReason = 'cursor_unresolved';
          extraWarnings.push('API indicated previous page without a pagination cursor (cursor_unresolved).');
          break;
        }
        if (pageCount >= maxPages) {
          hitPageCap = true;
          break;
        }
        const cursorKey = cursorUrl ? `url:${cursorUrl}` : `cur:${cursor}`;
        if (seenCursors.has(cursorKey)) {
          unresolvedReason = 'cursor_unresolved';
          extraWarnings.push('Pagination cursor repeated without yielding older messages (cursor_unresolved).');
          break;
        }
        seenCursors.add(cursorKey);

        let acceptedData = null;
        let stopWithHttpError = false;

        try {
          if (cursorUrl) {
            const nextRes = await fetchWithRetry(cursorUrl, makeAuthInit, retryOpts);
            if (nextRes.ok) {
              const nextData = await nextRes.json();
              if (hasUnseenMessages(nextData)) {
                acceptedData = nextData;
              }
            } else if (!cursor && nextRes.status !== 400 && nextRes.status !== 404 && nextRes.status !== 422) {
              extraWarnings.push(`Pagination stopped at HTTP ${nextRes.status}.`);
              stopWithHttpError = true;
            }
          }

          if (!acceptedData && !stopWithHttpError && cursor) {
            const candidates = lockedParam
              ? [lockedParam]
              : buildOrderedParamCandidates(cachedParam);

            for (const paramName of candidates) {
              const candidateUrl = buildV2Url(origin, conversationId, paramName, cursor);
              const nextRes = await fetchWithRetry(candidateUrl, makeAuthInit, retryOpts);

              if (nextRes.status === 400 || nextRes.status === 404 || nextRes.status === 422) {
                if (paramName === cachedParam) {
                  await clearCachedCursorParam();
                }
                continue;
              }

              if (!nextRes.ok) {
                extraWarnings.push(`Pagination stopped at HTTP ${nextRes.status}.`);
                stopWithHttpError = true;
                break;
              }

              const nextData = await nextRes.json();
              if (hasUnseenMessages(nextData)) {
                acceptedData = nextData;
                lockedParam = paramName;
                if (paramName !== cachedParam) {
                  await setCachedCursorParam(paramName);
                }
                break;
              }

              if (paramName === cachedParam) {
                await clearCachedCursorParam();
              }
            }
          }
        } catch (pageErr) {
          if (pageErr?.name === 'AbortError') throw pageErr;
          if (pageErr instanceof ChatGPTApiError) {
            extraWarnings.push(pageErr.message);
            stopWithHttpError = true;
          } else {
            throw pageErr;
          }
        }

        if (!acceptedData) {
          if (cachedParam && !lockedParam) {
            await clearCachedCursorParam();
          }
          if (!stopWithHttpError) {
            unresolvedReason = 'cursor_unresolved';
            extraWarnings.push('ChatGPT pagination returned no older messages across cursor parameters (cursor_unresolved).');
          }
          break;
        }

        pageCount++;
        for (const m of acceptedData.messages) {
          if (m?.id) seenMessageIds.add(m.id);
        }
        pagesNewestToOldest.push(acceptedData.messages);

        const nextMeta = discoverPaginationInfo(acceptedData, origin);
        hasPreviousPage = nextMeta.hasPreviousPage;
        cursor = nextMeta.cursor;
        cursorUrl = nextMeta.cursorUrl;

        const runningTotal = pagesNewestToOldest.reduce((sum, p) => sum + (p?.length || 0), 0);
        onProgress?.({
          messagesCaptured: runningTotal,
          method: 'API',
          elapsed: Date.now() - startTime
        });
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
        ...(unresolvedReason ? { reason: unresolvedReason } : {}),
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
      if (err.code === 'CONVERSATION_CHANGED') throw err;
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
