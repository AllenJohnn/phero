import {
  CHATGPT_API_ENDPOINTS,
  CHATGPT_API_QUERY_PARAMS,
  CHATGPT_MAX_PAGES,
  CHATGPT_BACKOFF_DEFAULTS,
  extractChatGPTConversationId
} from './api-constants.js';
import { fetchWithRetry, ChatGPTApiError } from './api-backoff.js';
import { parseLegacyMappingPayload, parseFlatMessagesPayload } from './api-parsers.js';
import { validateChatGPTApiResponse } from './schema-guard.js';
import { REASON_CODES } from '../../core/capture/role-counts.js';
import { verifyChatGPTCaptureAsync, buildChatGPTReportAsync } from '../../core/capture/verifier-client.js';
import {
  savePartialCaptureResume,
  loadPartialCaptureResume,
  clearPartialCaptureResume
} from './capture-resume.js';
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

function estimateByteLength(obj) {
  try {
    const str = JSON.stringify(obj);
    return typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(str).byteLength : str.length;
  } catch {
    return 0;
  }
}

function normalizeStopReasonCode(err) {
  if (!err) return REASON_CODES.NETWORK_ERROR;
  if (err.code === 'AUTH_EXPIRED' || err.code === 'UNAUTHORIZED' || err.status === 401 || err.status === 403) return REASON_CODES.AUTH_EXPIRED;
  if (err.code === 'RATE_LIMITED' || err.status === 429) return 'RATE_LIMITED';
  if (err.code === 'SERVER_ERROR' || (err.status >= 500 && err.status < 600)) return 'SERVER_ERROR';
  return REASON_CODES.NETWORK_ERROR;
}

function defaultAbortableSleep(ms, signal) {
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

function getCursorState({ cursor, cursorUrl, repeatedCursor, unresolvedCursor }) {
  if (repeatedCursor) return 'repeated';
  if (unresolvedCursor) return 'missing';
  if (cursorUrl) return 'url_cursor';
  if (cursor) return 'has_cursor';
  return 'none';
}

export async function fetchChatGPTConversationViaApi(pageUrl, options = {}) {
  const startTime = Date.now();
  const {
    fetchImpl = globalThis.fetch,
    onProgress,
    signal,
    maxPages = CHATGPT_MAX_PAGES,
    maxBytes = 64 * 1024 * 1024,
    sleepFn,
    includeToolAndSystem = false,
    domTurnCount = null,
    resumeFromCache = false,
    skipLegacyFallback = false,
    cooldownMs = CHATGPT_BACKOFF_DEFAULTS.cooldownMs,
    maxCooldownRounds = CHATGPT_BACKOFF_DEFAULTS.maxCooldownRounds,
    interPageDelayMs = CHATGPT_BACKOFF_DEFAULTS.interPageDelayMs,
    maxInterPageDelayMs = CHATGPT_BACKOFF_DEFAULTS.maxInterPageDelayMs
  } = options;

  const sleep = sleepFn || defaultAbortableSleep;
  let currentInterPageDelayMs = interPageDelayMs;
  const trace = [];
  const pushTrace = entry => {
    const record = {
      at: Date.now() - startTime,
      stage: entry.stage || 'api',
      page: entry.page ?? null,
      status: entry.status ?? null,
      code: entry.code || null,
      cursorState: entry.cursorState || null,
      message: entry.message || ''
    };
    trace.push(record);
    Logger.warn(`ChatGPT capture trace: ${record.message}`, {
      stage: record.stage,
      page: record.page,
      status: record.status,
      code: record.code,
      cursorState: record.cursorState
    });
    return record;
  };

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
    refreshOn403: true,
    onUnauthorized: refreshToken,
    onRateLimited: () => {
      // Adaptive slowdown: double inter-page delay after any 429 up to maxInterPageDelayMs
      currentInterPageDelayMs = Math.min(
        maxInterPageDelayMs,
        Math.max(250, currentInterPageDelayMs * 2)
      );
    }
  };

  const tryLegacyMapping = async () => {
    try {
      const legacyRes = await fetchWithRetry(
        `${origin}${CHATGPT_API_ENDPOINTS.CONVERSATION_LEGACY(conversationId)}`,
        makeAuthInit,
        retryOpts
      );
      if (!legacyRes || !legacyRes.ok) return null;
      const legacyData = await legacyRes.json();
      if (!legacyData || !legacyData.mapping || !legacyData.current_node) return null;
      const parsed = parseLegacyMappingPayload(legacyData, { includeToolAndSystem });
      const elapsedMs = Date.now() - startTime;
      const byteSize = estimateByteLength(legacyData);
      const verification = await verifyChatGPTCaptureAsync({
        rawChain: parsed.rawChain,
        rawMessages: parsed.rawMessages,
        messages: parsed.messages,
        roleCounts: parsed.roleCounts,
        hasPreviousPage: false,
        currentNode: parsed.tailMessageId || parsed.currentNode,
        domTurnCount,
        pages: [{ newIdsAdded: parsed.rawChain.length, overlapCount: 0, byteSize }],
        pageCount: 1,
        totalBytes: byteSize,
        maxPages,
        maxBytes
      });
      const methodRanges = [{ method: 'API_LEGACY', startIndex: 0, endIndex: Math.max(0, parsed.messages.length - 1), count: parsed.messages.length }];
      const verificationReport = await buildChatGPTReportAsync({
        verification,
        messages: parsed.messages,
        rawMessages: parsed.rawMessages,
        roleCounts: parsed.roleCounts,
        pageCount: 1,
        pageSizes: [parsed.rawChain.length],
        elapsedMs,
        endpointVariant: 'legacy_mapping',
        branch: parsed.branch,
        alternateVersionsCount: parsed.alternateVersionsCount,
        methodRanges,
        method: 'API'
      });
      const warnings = verification.checks.filter(c => c.status === 'fail' || c.status === 'warning').map(c => c.detail);
      return {
        ok: true,
        conversationId: legacyData.conversation_id || conversationId,
        title: parsed.title,
        messages: parsed.messages,
        rawMessages: parsed.rawMessages,
        rawChain: parsed.rawChain,
        completeness: verification.status,
        reasonCode: verification.reasonCode,
        warnings,
        branch: parsed.branch,
        branchCount: parsed.branchCount,
        alternateVersionsCount: parsed.alternateVersionsCount,
        roleCounts: parsed.roleCounts,
        verification,
        verificationReport,
        method: 'API',
        endpointVariant: 'legacy_mapping',
        methodRanges,
        pageCount: 1,
        pageSizes: [parsed.rawChain.length],
        elapsedMs,
        firstMessageId: parsed.messages[0]?.id ?? null,
        totalMessages: parsed.messages.length
      };
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
      return null;
    }
  };

  try {
    let endpointVariant = 'v2_conversations';
    let firstRes = await fetchWithRetry(buildV2Url(origin, conversationId), makeAuthInit, retryOpts);

    if (firstRes.status === 404 || firstRes.status === 405) {
      Logger.info('ChatGPT v2 endpoint returned ' + firstRes.status + ', falling back to legacy endpoint');
      endpointVariant = 'legacy_mapping';
      firstRes = await fetchWithRetry(
        `${origin}${CHATGPT_API_ENDPOINTS.CONVERSATION_LEGACY(conversationId)}`,
        makeAuthInit,
        retryOpts
      );
    }

    if (!firstRes.ok) {
      const code = firstRes.status === 404 ? REASON_CODES.ENDPOINT_CHANGED : `HTTP_${firstRes.status}`;
      return {
        ok: false,
        code,
        status: firstRes.status,
        reason: `ChatGPT API responded with HTTP ${firstRes.status}.`
      };
    }

    const firstData = await firstRes.json();
    if (process.env.NODE_ENV !== 'production') {
      recordSanitizedApiSample('chatgpt', firstData);
    }

    const schemaCheck = validateChatGPTApiResponse(firstData);
    if (!schemaCheck.ok) {
      return {
        ok: false,
        code: REASON_CODES.ENDPOINT_CHANGED,
        diagnostic: schemaCheck.diagnostic,
        reason: `ChatGPT changed its internal API; use Import from export instead. (${schemaCheck.diagnostic})`
      };
    }

    // Shape A: Legacy mapping + current_node
    if (firstData && firstData.mapping && firstData.current_node) {
      const parsed = parseLegacyMappingPayload(firstData, { includeToolAndSystem });
      const elapsedMs = Date.now() - startTime;
      const byteSize = estimateByteLength(firstData);
      const verification = await verifyChatGPTCaptureAsync({
        rawChain: parsed.rawChain,
        rawMessages: parsed.rawMessages,
        messages: parsed.messages,
        roleCounts: parsed.roleCounts,
        hasPreviousPage: false,
        currentNode: parsed.tailMessageId || parsed.currentNode,
        domTurnCount,
        pages: [{ newIdsAdded: parsed.rawChain.length, overlapCount: 0, byteSize }],
        pageCount: 1,
        totalBytes: byteSize,
        maxPages,
        maxBytes
      });
      const methodRanges = [{ method: 'API_LEGACY', startIndex: 0, endIndex: Math.max(0, parsed.messages.length - 1), count: parsed.messages.length }];
      const verificationReport = await buildChatGPTReportAsync({
        verification,
        messages: parsed.messages,
        rawMessages: parsed.rawMessages,
        roleCounts: parsed.roleCounts,
        pageCount: 1,
        pageSizes: [parsed.rawChain.length],
        elapsedMs,
        endpointVariant: 'legacy_mapping',
        branch: parsed.branch,
        alternateVersionsCount: parsed.alternateVersionsCount,
        methodRanges,
        method: 'API'
      });
      const warnings = verification.checks.filter(c => c.status === 'fail' || c.status === 'warning').map(c => c.detail);
      if (verification.status === 'COMPLETE') clearPartialCaptureResume(conversationId);
      onProgress?.({
        messagesCaptured: parsed.messages.length,
        pagesFetched: 1,
        method: 'API',
        elapsed: elapsedMs
      });
      return {
        ok: true,
        conversationId: firstData.conversation_id || conversationId,
        title: parsed.title,
        messages: parsed.messages,
        rawMessages: parsed.rawMessages,
        rawChain: parsed.rawChain,
        completeness: verification.status,
        reasonCode: verification.reasonCode,
        warnings,
        branch: parsed.branch,
        branchCount: parsed.branchCount,
        alternateVersionsCount: parsed.alternateVersionsCount,
        roleCounts: parsed.roleCounts,
        verification,
        verificationReport,
        method: 'API',
        endpointVariant: 'legacy_mapping',
        methodRanges,
        pageCount: 1,
        pageSizes: [parsed.rawChain.length],
        elapsedMs,
        firstMessageId: parsed.messages[0]?.id ?? null,
        totalMessages: parsed.messages.length
      };
    }

    // Shape B: Flat messages[] + pagination metadata + current_node
    if (firstData && Array.isArray(firstData.messages)) {
      const resumed = resumeFromCache ? loadPartialCaptureResume(conversationId) : null;
      const useResume = Boolean(resumed && resumed.pagesNewestToOldest.length > 0 && resumed.lastCursor);

      const pagesNewestToOldest = useResume ? resumed.pagesNewestToOldest.slice() : [firstData.messages];
      const pageSizes = useResume ? resumed.pageSizes.slice() : [firstData.messages.length];
      const firstBytes = estimateByteLength(firstData);
      const pageMeta = useResume
        ? resumed.pageMeta.slice()
        : [{ newIdsAdded: firstData.messages.length, overlapCount: 0, byteSize: firstBytes }];
      let totalBytes = useResume ? resumed.totalBytes : firstBytes;

      const seenMessageIds = new Set();
      for (const page of pagesNewestToOldest) {
        for (const m of page || []) {
          if (m?.id) seenMessageIds.add(m.id);
        }
      }

      const firstMeta = discoverPaginationInfo(firstData, origin);
      let hasPreviousPage = useResume ? true : firstMeta.hasPreviousPage;
      let cursor = useResume ? resumed.lastCursor : firstMeta.cursor;
      let cursorUrl = useResume ? resumed.lastCursorUrl : firstMeta.cursorUrl;

      const currentNode = (useResume ? resumed.currentNode : null) || firstData.current_node || firstData.messages.at(-1)?.id || null;
      const hasVersions = Boolean(firstData.has_versions || resumed?.hasVersions);
      const title = firstData.title || resumed?.title || 'ChatGPT Conversation';

      const seenCursors = new Set(useResume ? resumed.seenCursors : []);
      const cachedParam = await getCachedCursorParam();
      let lockedParam = useResume ? resumed.lockedParam : null;
      let pageCount = pagesNewestToOldest.length;
      let hitPageCap = false;
      let hitByteCap = false;
      let repeatedCursor = false;
      let unresolvedCursor = false;
      let stopReasonCode = null;
      let stopHttpStatus = null;
      let unresolvedReason = null;
      let conversationModified = false;
      let apiStopInfo = null;
      let cooldownRoundsUsed = 0;
      const extraWarnings = [];

      const countPageProgress = data => {
        const list = Array.isArray(data?.messages) ? data.messages : [];
        let newIdsAdded = 0;
        let overlapCount = 0;
        for (const m of list) {
          if (!m?.id) continue;
          if (seenMessageIds.has(m.id)) overlapCount++;
          else newIdsAdded++;
        }
        return { newIdsAdded, overlapCount, total: list.length };
      };

      const isCooldownRetryable = code =>
        code === 'RATE_LIMITED' || code === 'SERVER_ERROR' || code === REASON_CODES.NETWORK_ERROR;

      onProgress?.({
        messagesCaptured: seenMessageIds.size,
        pagesFetched: pageCount,
        method: 'API',
        stage: 'api',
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
          unresolvedCursor = true;
          unresolvedReason = 'cursor_unresolved';
          stopReasonCode = REASON_CODES.CURSOR_MISSING;
          apiStopInfo = {
            code: stopReasonCode,
            httpStatus: null,
            page: pageCount,
            cursorState: 'missing',
            message: `API stopped at page ${pageCount}: ${stopReasonCode} (no cursor)`
          };
          pushTrace({ stage: 'api', page: pageCount, status: null, code: stopReasonCode, cursorState: 'missing', message: apiStopInfo.message });
          extraWarnings.push('API indicated previous page without a pagination cursor (cursor_unresolved).');
          break;
        }
        if (pageCount >= maxPages) {
          hitPageCap = true;
          stopReasonCode = REASON_CODES.PAGE_LIMIT_EXCEEDED;
          apiStopInfo = {
            code: stopReasonCode,
            httpStatus: null,
            page: pageCount,
            cursorState: getCursorState({ cursor, cursorUrl }),
            message: `API stopped at page ${pageCount}: ${stopReasonCode}`
          };
          pushTrace({ stage: 'api', page: pageCount, code: stopReasonCode, cursorState: apiStopInfo.cursorState, message: apiStopInfo.message });
          extraWarnings.push(`Reached maximum pagination cap (${maxPages} pages).`);
          break;
        }
        if (totalBytes >= maxBytes) {
          hitByteCap = true;
          stopReasonCode = REASON_CODES.BYTE_LIMIT_EXCEEDED;
          apiStopInfo = {
            code: stopReasonCode,
            httpStatus: null,
            page: pageCount,
            cursorState: getCursorState({ cursor, cursorUrl }),
            message: `API stopped at page ${pageCount}: ${stopReasonCode}`
          };
          pushTrace({ stage: 'api', page: pageCount, code: stopReasonCode, cursorState: apiStopInfo.cursorState, message: apiStopInfo.message });
          extraWarnings.push(`Reached max byte limit (${maxBytes} bytes).`);
          break;
        }
        const cursorKey = cursorUrl ? `url:${cursorUrl}` : `cur:${cursor}`;
        if (seenCursors.has(cursorKey)) {
          repeatedCursor = true;
          unresolvedReason = 'cursor_unresolved';
          stopReasonCode = REASON_CODES.CURSOR_REPEATED;
          apiStopInfo = {
            code: stopReasonCode,
            httpStatus: null,
            page: pageCount,
            cursorState: 'repeated',
            message: `API stopped at page ${pageCount}: ${stopReasonCode}`
          };
          pushTrace({ stage: 'api', page: pageCount, code: stopReasonCode, cursorState: 'repeated', message: apiStopInfo.message });
          extraWarnings.push('Pagination cursor repeated without yielding older messages (cursor_unresolved).');
          break;
        }
        seenCursors.add(cursorKey);

        // Small adaptive inter-page delay (slows down automatically after any 429)
        if (pageCount > 0 && currentInterPageDelayMs > 0) {
          await sleep(currentInterPageDelayMs, signal);
        }

        let acceptedData = null;
        let acceptedStats = null;
        let stopWithHttpError = false;
        stopHttpStatus = null;

        try {
          if (cursorUrl) {
            const nextRes = await fetchWithRetry(cursorUrl, makeAuthInit, retryOpts);
            if (nextRes.ok) {
              const nextData = await nextRes.json();
              const stats = countPageProgress(nextData);
              if (stats.newIdsAdded > 0) {
                acceptedData = nextData;
                acceptedStats = stats;
              }
            } else if (!cursor && nextRes.status !== 400 && nextRes.status !== 404 && nextRes.status !== 422) {
              stopHttpStatus = nextRes.status;
              stopReasonCode = (nextRes.status === 401 || nextRes.status === 403) ? REASON_CODES.AUTH_EXPIRED : `HTTP_${nextRes.status}`;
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
                stopHttpStatus = nextRes.status;
                stopReasonCode = (nextRes.status === 401 || nextRes.status === 403) ? REASON_CODES.AUTH_EXPIRED : `HTTP_${nextRes.status}`;
                extraWarnings.push(`Pagination stopped at HTTP ${nextRes.status}.`);
                stopWithHttpError = true;
                break;
              }

              const nextData = await nextRes.json();
              const stats = countPageProgress(nextData);
              if (stats.newIdsAdded > 0) {
                acceptedData = nextData;
                acceptedStats = stats;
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
          // Allow resuming this exact cursor on a later retry or cool-down round
          seenCursors.delete(cursorKey);
          stopHttpStatus = pageErr?.status ?? null;
          stopReasonCode = normalizeStopReasonCode(pageErr);
          if (pageErr instanceof ChatGPTApiError) {
            extraWarnings.push(pageErr.message);
            stopWithHttpError = true;
          } else {
            extraWarnings.push(`Network error during pagination (${pageErr instanceof Error ? pageErr.message : 'unknown'}).`);
            stopWithHttpError = true;
          }
        }

        if (!acceptedData) {
          // Step (a): cool-down resume from the exact last good cursor up to maxCooldownRounds
          if (stopWithHttpError && isCooldownRetryable(stopReasonCode) && cooldownRoundsUsed < maxCooldownRounds) {
            cooldownRoundsUsed++;
            const cursorState = getCursorState({ cursor, cursorUrl });
            const statusText = `API stopped at page ${pageCount}: ${stopReasonCode}${stopHttpStatus ? ` (HTTP ${stopHttpStatus})` : ''}, cooling down (${cooldownRoundsUsed}/${maxCooldownRounds})…`;
            pushTrace({
              stage: 'cooldown',
              page: pageCount,
              status: stopHttpStatus,
              code: stopReasonCode,
              cursorState,
              message: statusText
            });
            onProgress?.({
              messagesCaptured: seenMessageIds.size,
              pagesFetched: pageCount,
              method: 'API',
              stage: 'cooldown',
              statusText,
              apiStopInfo: { code: stopReasonCode, httpStatus: stopHttpStatus, page: pageCount, cursorState, message: statusText },
              elapsed: Date.now() - startTime
            });
            await sleep(cooldownMs, signal);
            // Reset transient flag and retry this exact cursor
            stopReasonCode = null;
            stopHttpStatus = null;
            continue;
          }

          if (cachedParam && !lockedParam) {
            await clearCachedCursorParam();
          }
          if (!stopWithHttpError) {
            unresolvedCursor = true;
            unresolvedReason = 'cursor_unresolved';
            stopReasonCode = REASON_CODES.CURSOR_NO_PROGRESS;
            extraWarnings.push('ChatGPT pagination returned no older messages across cursor parameters (cursor_unresolved).');
          }
          const cursorState = getCursorState({ cursor, cursorUrl, unresolvedCursor });
          apiStopInfo = {
            code: stopReasonCode,
            httpStatus: stopHttpStatus,
            page: pageCount,
            cursorState,
            message: `API stopped at page ${pageCount}: ${stopReasonCode}${stopHttpStatus ? ` (HTTP ${stopHttpStatus})` : ''}`
          };
          pushTrace({
            stage: 'api',
            page: pageCount,
            status: stopHttpStatus,
            code: stopReasonCode,
            cursorState,
            message: apiStopInfo.message
          });
          break;
        }

        if (acceptedData.current_node && currentNode && acceptedData.current_node !== currentNode) {
          conversationModified = true;
          extraWarnings.push('Conversation changed while capturing (new message arrived mid-capture).');
        }

        pageCount++;
        const pageBytes = estimateByteLength(acceptedData);
        totalBytes += pageBytes;
        for (const m of acceptedData.messages) {
          if (m?.id) seenMessageIds.add(m.id);
        }
        pagesNewestToOldest.push(acceptedData.messages);
        pageSizes.push(acceptedData.messages.length);
        pageMeta.push({
          newIdsAdded: acceptedStats?.newIdsAdded ?? acceptedData.messages.length,
          overlapCount: acceptedStats?.overlapCount ?? 0,
          byteSize: pageBytes
        });

        const nextMeta = discoverPaginationInfo(acceptedData, origin);
        hasPreviousPage = nextMeta.hasPreviousPage;
        cursor = nextMeta.cursor;
        cursorUrl = nextMeta.cursorUrl;

        onProgress?.({
          messagesCaptured: seenMessageIds.size,
          pagesFetched: pageCount,
          method: 'API',
          stage: 'api',
          elapsed: Date.now() - startTime
        });
      }

      const pagesOldestToNewest = pagesNewestToOldest.slice().reverse();
      const orderedRaw = dedupeRawMessagesOldestFirst(pagesOldestToNewest);
      const parsed = parseFlatMessagesPayload(orderedRaw, {
        currentNode,
        hasVersions,
        title,
        includeToolAndSystem
      });

      const effectiveStopCode = stopReasonCode || (conversationModified ? REASON_CODES.CONVERSATION_MODIFIED : null);
      const verification = await verifyChatGPTCaptureAsync({
        rawChain: parsed.rawChain,
        rawMessages: parsed.rawMessages,
        messages: parsed.messages,
        roleCounts: parsed.roleCounts,
        hasPreviousPage,
        currentNode,
        domTurnCount,
        pages: pageMeta,
        pageCount,
        seenCursors: Array.from(seenCursors),
        repeatedCursor,
        unresolvedCursor,
        hitPageCap,
        hitByteCap,
        maxPages,
        maxBytes,
        totalBytes,
        stopReasonCode: effectiveStopCode
      });

      const elapsedMs = Date.now() - startTime;
      const methodRanges = [{ method: 'API_V2', startIndex: 0, endIndex: Math.max(0, parsed.messages.length - 1), count: parsed.messages.length }];
      const verificationReport = await buildChatGPTReportAsync({
        verification,
        messages: parsed.messages,
        rawMessages: parsed.rawMessages,
        roleCounts: parsed.roleCounts,
        pageCount,
        pageSizes,
        elapsedMs,
        endpointVariant,
        branch: parsed.branch,
        alternateVersionsCount: parsed.alternateVersionsCount,
        methodRanges,
        method: 'API',
        apiStopInfo,
        trace
      });

      const failDetails = verification.checks.filter(c => c.status === 'fail' || c.status === 'warning').map(c => c.detail);
      const allWarnings = [...new Set([...extraWarnings, ...failDetails])];
      const completeness = verification.status;

      if (completeness === 'COMPLETE') {
        clearPartialCaptureResume(conversationId);
      } else if (hasPreviousPage || cursor || cursorUrl) {
        savePartialCaptureResume(conversationId, {
          title: parsed.title,
          currentNode,
          hasVersions,
          lastCursor: cursor,
          lastCursorUrl: cursorUrl,
          lockedParam,
          seenCursors: Array.from(seenCursors),
          pagesNewestToOldest,
          pageSizes,
          pageMeta,
          totalBytes
        });
      }

      // Step (b): if v2 API ended PARTIAL after cool-down rounds, try legacy mapping endpoint
      if (completeness === 'PARTIAL' && !skipLegacyFallback && effectiveStopCode !== REASON_CODES.AUTH_EXPIRED) {
        const stopCode = apiStopInfo?.code || effectiveStopCode || 'PARTIAL';
        const switchMsg = `API stopped at page ${pageCount}: ${stopCode}, switching to legacy`;
        pushTrace({
          stage: 'legacy',
          page: pageCount,
          status: apiStopInfo?.httpStatus ?? null,
          code: stopCode,
          cursorState: apiStopInfo?.cursorState || null,
          message: switchMsg
        });
        onProgress?.({
          messagesCaptured: seenMessageIds.size,
          pagesFetched: pageCount,
          method: 'legacy',
          stage: 'legacy',
          statusText: switchMsg,
          apiStopInfo,
          elapsed: Date.now() - startTime
        });
        const legacyResult = await tryLegacyMapping();
        if (legacyResult && (legacyResult.completeness === 'COMPLETE' || legacyResult.messages.length > parsed.messages.length)) {
          return {
            ...legacyResult,
            apiStopInfo,
            trace,
            verificationReport: {
              ...legacyResult.verificationReport,
              ...(apiStopInfo ? { apiStopInfo } : {}),
              trace
            }
          };
        }
        pushTrace({
          stage: 'legacy',
          page: pageCount,
          status: null,
          code: 'LEGACY_UNAVAILABLE',
          cursorState: null,
          message: 'Legacy mapping endpoint unavailable or incomplete'
        });
      }

      return {
        ok: true,
        conversationId: firstData.conversation_id || conversationId,
        title: parsed.title,
        messages: parsed.messages,
        rawMessages: parsed.rawMessages,
        rawChain: parsed.rawChain,
        completeness,
        reasonCode: effectiveStopCode || verification.reasonCode,
        ...(unresolvedReason ? { reason: unresolvedReason } : {}),
        ...(apiStopInfo ? { apiStopInfo } : {}),
        trace,
        warnings: allWarnings,
        branch: parsed.branch,
        branchCount: parsed.branchCount,
        alternateVersionsCount: parsed.alternateVersionsCount,
        roleCounts: parsed.roleCounts,
        verification,
        verificationReport,
        method: 'API',
        endpointVariant,
        methodRanges,
        pageCount,
        pageSizes,
        elapsedMs,
        firstMessageId: parsed.messages[0]?.id ?? null,
        totalMessages: parsed.messages.length
      };
    }

    return {
      ok: false,
      code: REASON_CODES.ENDPOINT_CHANGED,
      reason: 'ChatGPT API response did not match expected messages or mapping shape.'
    };
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    if (err instanceof ChatGPTApiError) {
      if (err.code === 'CONVERSATION_CHANGED') throw err;
      return {
        ok: false,
        code: err.status === 401 ? REASON_CODES.AUTH_EXPIRED : err.code,
        status: err.status,
        loggedOut: err.status === 401,
        reason: err.message
      };
    }
    return {
      ok: false,
      code: REASON_CODES.NETWORK_ERROR,
      reason: err instanceof Error ? err.message : 'ChatGPT API network error.'
    };
  }
}
