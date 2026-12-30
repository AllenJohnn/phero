import {
  CHATGPT_API_ENDPOINTS,
  CHATGPT_MAX_PAGES,
  CHATGPT_BACKOFF_DEFAULTS,
  extractChatGPTConversationId
} from './api-constants.js';
import { fetchWithRetry, ChatGPTApiError } from './api-backoff.js';
import { parseFlatMessagesPayload } from './api-parsers.js';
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
import {
  fetchChatGPTSessionToken,
  buildV2Url,
  dedupeRawMessagesOldestFirst,
  estimateByteLength,
  normalizeStopReasonCode,
  defaultAbortableSleep,
  getCursorState
} from './api-helpers.js';
import {
  buildLegacyMappingResult,
  tryLegacyMappingFetch,
  fetchLegacyForCrossCheck,
  summarizeLegacyMapping,
  summarizeVisibleRawMessages,
  orderedHashesEqual,
  diffShownTurns,
  DEFAULT_DEEP_VERIFY_TIMEOUT_MS
} from './api-legacy.js';
import { Logger } from '../../shared/logger.js';
import { recordSanitizedApiSample } from '../../shared/sample-sanitizer.js';

const DEFAULT_API_TIMEOUT_MS = 60000;
const STANDARD_VERIFICATION_LABEL = 'Standard — confirmed by ChatGPT pagination';

function makePageLogEntry(pageIndex, data, meta) {
  const count = Array.isArray(data?.messages) ? data.messages.length : 0;
  const hasPreviousPage = meta?.hasPreviousPage === true
    ? true
    : meta?.hasPreviousPage === false
      ? false
      : 'MISSING';
  return {
    pageIndex,
    count,
    hasPreviousPage,
    cursorPresent: Boolean(meta?.cursor || meta?.cursorUrl)
  };
}

function collectPayloadKeys(firstData, orderedRaw) {
  const oldestRawObj = orderedRaw?.[0] && typeof orderedRaw[0] === 'object' ? orderedRaw[0] : null;
  const newestRawObj = orderedRaw?.length > 0 && typeof orderedRaw[orderedRaw.length - 1] === 'object'
    ? orderedRaw[orderedRaw.length - 1]
    : null;
  const pageInfoObj = firstData?.page_info && typeof firstData.page_info === 'object' && !Array.isArray(firstData.page_info)
    ? firstData.page_info
    : null;
  return {
    oldestMessageKeys: oldestRawObj ? Object.keys(oldestRawObj) : [],
    newestMessageKeys: newestRawObj ? Object.keys(newestRawObj) : [],
    pageInfoKeys: pageInfoObj ? Object.keys(pageInfoObj) : []
  };
}

export async function runDeepVerifyCrossCheck({
  origin = 'https://chatgpt.com',
  conversationId,
  rawMessages = [],
  currentNode = null,
  fetchImpl = globalThis.fetch,
  signal,
  timeoutMs = DEFAULT_DEEP_VERIFY_TIMEOUT_MS
} = {}) {
  const startedAt = Date.now();
  if (!conversationId) {
    return { status: 'unavailable', reason: 'NO_CONVERSATION_ID', label: 'Deep: not available', elapsedMs: 0 };
  }
  const accessToken = await fetchChatGPTSessionToken({ origin, fetchImpl, signal });
  if (!accessToken) {
    return { status: 'unavailable', reason: 'LOGGED_OUT', label: 'Deep: not available', elapsedMs: Date.now() - startedAt };
  }
  const makeAuthInit = () => ({
    method: 'GET',
    credentials: 'include',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json'
    }
  });
  const ccRes = await fetchLegacyForCrossCheck({
    origin,
    conversationId,
    fetchImpl,
    makeAuthInit,
    signal,
    timeoutMs
  });
  const elapsedMs = Date.now() - startedAt;
  if (!ccRes.available) {
    return {
      status: ccRes.reason === 'ABORTED' ? 'cancelled' : 'unavailable',
      reason: ccRes.reason,
      label: ccRes.reason === 'ABORTED' ? 'Deep: cancelled' : `Deep: not available (${ccRes.reason})`,
      elapsedMs
    };
  }
  const legacySummary = await summarizeLegacyMapping(ccRes.data);
  if (!legacySummary) {
    return {
      status: 'unavailable',
      reason: 'INVALID_LEGACY_SUMMARY',
      label: 'Deep: not available (invalid legacy payload)',
      elapsedMs: Date.now() - startedAt
    };
  }
  const v2Summary = await summarizeVisibleRawMessages(rawMessages);
  const fullOrderMatch = orderedHashesEqual(legacySummary.visibleIdHashes, v2Summary.visibleIdHashes);
  const tailMatchesCurrent = Boolean(legacySummary.tailMatchesCurrent && (!currentNode || legacySummary.tailNodeId === currentNode));

  if (fullOrderMatch) {
    return {
      status: 'verified',
      label: `Deep check: all ${v2Summary.visibleCount} messages match`,
      apiVisibleCount: v2Summary.visibleCount,
      legacyVisibleCount: legacySummary.visibleCount,
      reachesRoot: Boolean(legacySummary.reachesRoot),
      tailMatchesCurrent,
      diff: { onlyInV2: [], onlyInLegacy: [] },
      elapsedMs: Date.now() - startedAt
    };
  }

  const rawDiff = await diffShownTurns(v2Summary.visibleEntries, legacySummary.visibleEntries);
  const INTERNAL_CONTENT_TYPES = new Set([
    'thoughts', 'reasoning_recap', 'code', 'execution_output', 'canvas', 'textdoc',
    'document', 'tether_browsing_display', 'tether_quote', 'sonic_webpage', 'computer_output'
  ]);
  const v2AllIds = v2Summary.allIds;
  const legacyAllIds = legacySummary.allIds;
  const missingInLegacy = v2Summary.visibleEntries.filter(e => !legacyAllIds.has(e.id));
  const missingInV2 = legacySummary.visibleEntries.filter(e => !v2AllIds.has(e.id));
  const classificationOnly = missingInLegacy.length === 0 && missingInV2.length === 0;

  if (classificationOnly) {
    return {
      status: 'verified',
      note: 'classification_only_diff',
      label: `Deep check: all ${v2Summary.visibleCount} messages match`,
      apiVisibleCount: v2Summary.visibleCount,
      legacyVisibleCount: legacySummary.visibleCount,
      reachesRoot: Boolean(legacySummary.reachesRoot),
      tailMatchesCurrent,
      diff: rawDiff,
      elapsedMs: Date.now() - startedAt
    };
  }

  const rawById = new Map((rawMessages || []).filter(m => m?.id).map(m => [m.id, m]));
  const extraInternalSteps = missingInLegacy.length > 0 && missingInLegacy.every(e => {
    const ct = rawById.get(e.id)?.content?.content_type;
    return Boolean(ct && INTERNAL_CONTENT_TYPES.has(ct));
  });
  const suffix = extraInternalSteps ? ' (extra internal steps shown by v2)' : '';
  const onlyInV2Count = rawDiff.onlyInV2.length;
  const onlyInLegacyCount = rawDiff.onlyInLegacy.length;

  // Never mark mismatch unless legacy has messages that v2 lacks
  if (onlyInLegacyCount === 0) {
    return {
      status: 'verified',
      note: 'v2_superset',
      label: `Deep check: ${onlyInV2Count} only in v2, 0 only in legacy${suffix}`,
      apiVisibleCount: v2Summary.visibleCount,
      legacyVisibleCount: legacySummary.visibleCount,
      reachesRoot: Boolean(legacySummary.reachesRoot),
      tailMatchesCurrent,
      diff: rawDiff,
      elapsedMs: Date.now() - startedAt
    };
  }

  return {
    status: 'mismatch',
    label: `Deep check: ${onlyInV2Count} only in v2, ${onlyInLegacyCount} only in legacy${suffix}`,
    apiVisibleCount: v2Summary.visibleCount,
    legacyVisibleCount: legacySummary.visibleCount,
    reachesRoot: Boolean(legacySummary.reachesRoot),
    tailMatchesCurrent,
    diff: rawDiff,
    elapsedMs: Date.now() - startedAt
  };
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
    skipLegacyFallback = true,
    apiTimeoutMs = DEFAULT_API_TIMEOUT_MS,
    deepVerifyTimeoutMs = DEFAULT_DEEP_VERIFY_TIMEOUT_MS,
    forceCrossCheck = false,
    onLiveReport,
    cooldownMs = CHATGPT_BACKOFF_DEFAULTS.cooldownMs,
    maxCooldownRounds = CHATGPT_BACKOFF_DEFAULTS.maxCooldownRounds,
    interPageDelayMs = CHATGPT_BACKOFF_DEFAULTS.interPageDelayMs,
    maxInterPageDelayMs = CHATGPT_BACKOFF_DEFAULTS.maxInterPageDelayMs
  } = options;

  const sleep = sleepFn || defaultAbortableSleep;
  let currentInterPageDelayMs = interPageDelayMs;
  const trace = [];
  const pageLog = [];
  let latestPayloadKeys = null;
  const emitLiveReport = (stage, extra = {}) => {
    try {
      onLiveReport?.({
        stage,
        elapsedMs: Date.now() - startTime,
        pageCount: pageLog.length,
        pageLog: pageLog.slice(),
        trace: trace.slice(-50),
        v2PayloadKeys: latestPayloadKeys,
        ...extra
      });
    } catch {}
  };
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

  const apiDeadline = startTime + apiTimeoutMs;
  const apiTimeoutController = new AbortController();
  const onExternalAbortForApi = () => apiTimeoutController.abort();
  if (signal) {
    if (signal.aborted) apiTimeoutController.abort();
    else signal.addEventListener('abort', onExternalAbortForApi, { once: true });
  }
  const apiTimer = apiTimeoutMs > 0 && Number.isFinite(apiTimeoutMs)
    ? setTimeout(() => apiTimeoutController.abort(), apiTimeoutMs)
    : null;
  const effectiveSignal = apiTimeoutController.signal;

  const retryOpts = {
    fetchImpl,
    signal: effectiveSignal,
    sleepFn,
    refreshOn403: true,
    onUnauthorized: refreshToken,
    onRateLimited: () => {
      currentInterPageDelayMs = Math.min(
        maxInterPageDelayMs,
        Math.max(250, currentInterPageDelayMs * 2)
      );
    }
  };

  emitLiveReport('api_start');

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
      const legacyResult = await buildLegacyMappingResult({
        legacyData: firstData,
        conversationId,
        includeToolAndSystem,
        domTurnCount,
        maxPages,
        maxBytes,
        startTime
      });
      if (legacyResult.completeness === 'COMPLETE') clearPartialCaptureResume(conversationId);
      onProgress?.({
        messagesCaptured: legacyResult.messages.length,
        pagesFetched: 1,
        method: 'API',
        elapsed: legacyResult.elapsedMs
      });
      return legacyResult;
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
      if (!useResume) {
        pageLog.push(makePageLogEntry(0, firstData, firstMeta));
      }
      latestPayloadKeys = collectPayloadKeys(firstData, firstData.messages);
      emitLiveReport('api', { status: 'capturing' });
      let hasPreviousPage = useResume ? true : firstMeta.hasPreviousPage;
      let cursor = useResume ? resumed.lastCursor : firstMeta.cursor;
      let cursorUrl = useResume ? resumed.lastCursorUrl : firstMeta.cursorUrl;
      let paginationReason = firstMeta.reason || null;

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
        if (effectiveSignal.aborted || Date.now() >= apiDeadline) {
          stopReasonCode = 'STAGE_TIMEOUT:api';
          apiStopInfo = {
            code: stopReasonCode,
            httpStatus: null,
            page: pageCount,
            cursorState: getCursorState({ cursor, cursorUrl }),
            message: `API stopped at page ${pageCount}: ${stopReasonCode} (budget ${apiTimeoutMs}ms exceeded)`
          };
          pushTrace({ stage: 'api', page: pageCount, code: stopReasonCode, cursorState: apiStopInfo.cursorState, message: apiStopInfo.message });
          extraWarnings.push(`API phase timed out after ${apiTimeoutMs}ms; keeping ${seenMessageIds.size} fetched records.`);
          emitLiveReport('api_timeout', { reasonCode: stopReasonCode });
          break;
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
          if (signal?.aborted) throw pageErr;
          if (pageErr?.name === 'AbortError' && effectiveSignal.aborted) {
            stopReasonCode = 'STAGE_TIMEOUT:api';
            stopHttpStatus = null;
            extraWarnings.push(`API phase timed out after ${apiTimeoutMs}ms; keeping ${seenMessageIds.size} fetched records.`);
            stopWithHttpError = true;
            break;
          }
          if (pageErr?.name === 'AbortError') throw pageErr;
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
          if (stopReasonCode === 'STAGE_TIMEOUT:api') {
            apiStopInfo = {
              code: stopReasonCode,
              httpStatus: null,
              page: pageCount,
              cursorState: getCursorState({ cursor, cursorUrl }),
              message: `API stopped at page ${pageCount}: ${stopReasonCode} (budget ${apiTimeoutMs}ms exceeded)`
            };
            pushTrace({ stage: 'api', page: pageCount, code: stopReasonCode, cursorState: apiStopInfo.cursorState, message: apiStopInfo.message });
            emitLiveReport('api_timeout', { reasonCode: stopReasonCode });
            break;
          }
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
        pageLog.push(makePageLogEntry(pageCount - 1, acceptedData, nextMeta));
        emitLiveReport('api', { status: 'capturing' });
        hasPreviousPage = nextMeta.hasPreviousPage;
        cursor = nextMeta.cursor;
        cursorUrl = nextMeta.cursorUrl;
        if (nextMeta.reason) paginationReason = nextMeta.reason;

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
      const v2PayloadKeys = collectPayloadKeys(firstData, orderedRaw);
      latestPayloadKeys = v2PayloadKeys;
      const parsed = parseFlatMessagesPayload(orderedRaw, {
        currentNode,
        hasVersions,
        title,
        includeToolAndSystem
      });

      const effectiveStopCode = stopReasonCode || (conversationModified ? REASON_CODES.CONVERSATION_MODIFIED : null);
      if (hasPreviousPage === undefined && paginationReason) {
        extraWarnings.push(`Pagination end could not be confirmed (${paginationReason}).`);
      }
      let verification = await verifyChatGPTCaptureAsync({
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

      let completeness = verification.status;
      let finalReasonCode = effectiveStopCode || verification.reasonCode;
      let crossCheck = null;
      let verificationLevel = null;
      const hasExplicitEnd = hasPreviousPage === false;
      const sumPageSizes = pageSizes.reduce((acc, n) => acc + (n || 0), 0);
      const tailMatchesCurrentNode = Boolean(
        currentNode && orderedRaw.length > 0 && orderedRaw[orderedRaw.length - 1]?.id === currentNode
      );
      const uniqueIdsMatchSum = orderedRaw.length === sumPageSizes && seenMessageIds.size === orderedRaw.length;
      const hasHardFailCheck = verification.checks.some(c => c.status === 'fail');

      // FAST PATH (default): if v2 explicitly ended, tail == current_node, IDs are unique
      // and equal sum of page sizes, and no hard check failed -> finish immediately without
      // blocking on legacy endpoint or DOM scrolling.
      const canUseFastPath = hasExplicitEnd
        && tailMatchesCurrentNode
        && uniqueIdsMatchSum
        && !effectiveStopCode
        && !hasHardFailCheck
        && !forceCrossCheck;

      const normalizeV2ParentChecks = checksList => checksList.map(c => {
        if (
          endpointVariant === 'v2_conversations'
          && (c.id === 'HEAD_IS_ROOT' || c.id === 'CHAIN_INTEGRITY')
          && c.status === 'unknown'
        ) {
          return {
            ...c,
            status: 'not_available',
            reasonCode: 'NOT_AVAILABLE',
            detail: 'not available from this endpoint (v2 API does not provide parent links).'
          };
        }
        return c;
      });

      if (canUseFastPath) {
        completeness = 'COMPLETE';
        finalReasonCode = REASON_CODES.OK;
        verificationLevel = STANDARD_VERIFICATION_LABEL;
        crossCheck = {
          status: 'skipped',
          note: 'Standard verification (fast path); run Deep verify for optional legacy cross-check.'
        };
        const fastChecks = [
          ...normalizeV2ParentChecks(verification.checks),
          {
            id: 'STANDARD_PAGINATION',
            status: 'pass',
            reasonCode: REASON_CODES.OK,
            detail: `${STANDARD_VERIFICATION_LABEL} (explicit has_previous_page=false, tail matches current_node, ${orderedRaw.length} unique messages across ${pageCount} page(s)).`
          },
          {
            id: 'LEGACY_CROSS_CHECK',
            status: 'unknown',
            reasonCode: REASON_CODES.NOT_CROSS_CHECKED,
            detail: 'Standard verification trusts ChatGPT pagination flag. Use Deep verify to cross-check legacy mapping.'
          }
        ];
        verification = {
          ...verification,
          status: 'COMPLETE',
          reasonCode: REASON_CODES.OK,
          checks: fastChecks
        };
      } else {
        // Optional legacy cross-check ONLY when explicitly requested (forceCrossCheck)
        const shouldRunCrossCheck = Boolean(forceCrossCheck);
        if (!shouldRunCrossCheck) {
          verification.checks = normalizeV2ParentChecks(verification.checks);
          crossCheck = {
            status: 'skipped',
            note: 'not cross-checked (default fast path; use Deep verify on demand)'
          };
          verification.checks.push({
            id: 'LEGACY_CROSS_CHECK',
            status: 'unknown',
            reasonCode: REASON_CODES.NOT_CROSS_CHECKED,
            detail: effectiveStopCode
              ? `not cross-checked (capture stopped: ${effectiveStopCode}).`
              : 'not cross-checked (use Deep verify for optional legacy mapping check).'
          });
        } else {
          emitLiveReport('legacy_cross_check', { status: 'capturing' });
          let ccRes = await fetchLegacyForCrossCheck({
            origin,
            conversationId,
            fetchImpl,
            makeAuthInit,
            signal,
            timeoutMs: deepVerifyTimeoutMs
          });
          if (!ccRes.available) {
            verification.checks = normalizeV2ParentChecks(verification.checks);
            crossCheck = {
              status: 'unavailable',
              reason: ccRes.reason,
              note: 'not cross-checked'
            };
            verification.checks.push({
              id: 'LEGACY_CROSS_CHECK',
              status: 'unknown',
              reasonCode: REASON_CODES.NOT_CROSS_CHECKED,
              detail: `not cross-checked (legacy endpoint unavailable: ${ccRes.reason}).`
            });
          } else {
            const legacySummary = await summarizeLegacyMapping(ccRes.data);
            const v2Summary = await summarizeVisibleRawMessages(parsed.rawMessages);
            ccRes = null;
            const fullOrderMatch = legacySummary && orderedHashesEqual(legacySummary.visibleIdHashes, v2Summary.visibleIdHashes);
            const tailMatchesCurrent = Boolean(legacySummary && legacySummary.tailMatchesCurrent && (!currentNode || legacySummary.tailNodeId === currentNode));
            const rawDiff = legacySummary && !fullOrderMatch
              ? await diffShownTurns(v2Summary.visibleEntries, legacySummary.visibleEntries)
              : { onlyInV2: [], onlyInLegacy: [] };
            const classificationOnly = Boolean(
              legacySummary
              && !fullOrderMatch
              && v2Summary.visibleEntries.every(e => legacySummary.allIds.has(e.id))
              && legacySummary.visibleEntries.every(e => v2Summary.allIds.has(e.id))
            );
            const missingParentProof = completeness === 'UNKNOWN'
              && (finalReasonCode === REASON_CODES.HEAD_UNKNOWN || finalReasonCode === REASON_CODES.CHAIN_UNKNOWN);

            if (legacySummary && (fullOrderMatch || classificationOnly)) {
              const canUpgradeUnknown = missingParentProof
                && legacySummary.reachesRoot === true
                && tailMatchesCurrent;
              crossCheck = {
                status: 'verified',
                note: canUpgradeUnknown ? 'upgraded_via_legacy_proof' : (classificationOnly ? 'classification_only_diff' : 'cross-checked'),
                apiVisibleCount: v2Summary.visibleCount,
                legacyVisibleCount: legacySummary.visibleCount,
                reachesRoot: Boolean(legacySummary.reachesRoot),
                tailMatchesCurrent,
                ...(classificationOnly ? { diff: rawDiff } : {})
              };
              const upgradedChecks = verification.checks.map(c => {
                if (canUpgradeUnknown && c.id === 'HEAD_IS_ROOT' && c.status === 'unknown') {
                  return {
                    ...c,
                    status: 'pass',
                    reasonCode: REASON_CODES.OK,
                    verifiedBy: 'legacy_cross_check',
                    detail: 'Root confirmed via independent legacy mapping chain cross-check.'
                  };
                }
                if (canUpgradeUnknown && c.id === 'CHAIN_INTEGRITY' && c.status === 'unknown') {
                  return {
                    ...c,
                    status: 'pass',
                    reasonCode: REASON_CODES.OK,
                    verifiedBy: 'legacy_cross_check',
                    detail: 'Full ordered chain confirmed via independent legacy mapping hash match.'
                  };
                }
                return c;
              });
              upgradedChecks.push({
                id: 'LEGACY_CROSS_CHECK',
                status: 'pass',
                reasonCode: REASON_CODES.OK,
                detail: classificationOnly
                  ? `Cross-checked against legacy endpoint (all IDs present; pure classification difference ignored: v2 ${v2Summary.visibleCount} vs legacy ${legacySummary.visibleCount}).`
                  : canUpgradeUnknown
                    ? `Cross-checked against legacy endpoint (${legacySummary.visibleCount} visible turns, full ordered hashes, root, and tail verified).`
                    : `Cross-checked against legacy endpoint (${legacySummary.visibleCount} visible turns match).`
              });
              verification = {
                ...verification,
                checks: upgradedChecks,
                ...(canUpgradeUnknown ? { status: 'COMPLETE', reasonCode: REASON_CODES.OK } : {})
              };
              if (canUpgradeUnknown) {
                completeness = 'COMPLETE';
                finalReasonCode = REASON_CODES.OK;
              }
            } else if (legacySummary && rawDiff.onlyInLegacy.length === 0) {
              crossCheck = {
                status: 'verified',
                apiVisibleCount: v2Summary.visibleCount,
                legacyVisibleCount: legacySummary.visibleCount,
                diff: rawDiff,
                note: 'v2_superset'
              };
              verification = {
                ...verification,
                checks: [
                  ...verification.checks,
                  {
                    id: 'LEGACY_CROSS_CHECK',
                    status: 'pass',
                    reasonCode: REASON_CODES.OK,
                    detail: `Deep check: ${rawDiff.onlyInV2.length} only in v2, 0 only in legacy.`
                  }
                ]
              };
            } else {
              // Deep verify mismatch only informs; NEVER replaces or reorders the captured list.
              crossCheck = {
                status: 'mismatch',
                apiVisibleCount: v2Summary.visibleCount,
                legacyVisibleCount: legacySummary?.visibleCount ?? null,
                diff: rawDiff,
                note: 'LEGACY_MISMATCH'
              };
              verification = {
                ...verification,
                status: 'PARTIAL',
                reasonCode: REASON_CODES.LEGACY_MISMATCH,
                checks: [
                  ...verification.checks,
                  {
                    id: 'LEGACY_CROSS_CHECK',
                    status: 'fail',
                    reasonCode: REASON_CODES.LEGACY_MISMATCH,
                    detail: `Deep check: ${rawDiff.onlyInV2.length} only in v2, ${rawDiff.onlyInLegacy.length} only in legacy.`
                  }
                ]
              };
              completeness = 'PARTIAL';
              finalReasonCode = REASON_CODES.LEGACY_MISMATCH;
              extraWarnings.push(
                `Deep check: ${rawDiff.onlyInV2.length} only in v2, ${rawDiff.onlyInLegacy.length} only in legacy.`
              );
            }
          }
        }
      }

      const elapsedMs = Date.now() - startTime;
      const shownCount = parsed.roleCounts?.shownTurns ?? parsed.roleCounts?.visibleTurns ?? parsed.messages.length;
      const methodRanges = [{ method: 'API_V2', startIndex: 0, endIndex: Math.max(0, shownCount - 1), count: shownCount }];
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
        crossCheck,
        v2PayloadKeys,
        verificationLevel,
        pageLog,
        dropLedger: parsed.dropLedger,
        contentTypesSeen: parsed.contentTypesSeen,
        stage: 'complete',
        trace
      });
      emitLiveReport('complete', { status: completeness, reasonCode: finalReasonCode, verificationReport });

      const failDetails = verification.checks.filter(c => c.status === 'fail' || c.status === 'warning').map(c => c.detail);
      const allWarnings = [...new Set([...extraWarnings, ...failDetails])];

      if (completeness === 'COMPLETE') {
        clearPartialCaptureResume(conversationId);
      } else if (hasPreviousPage === true || cursor || cursorUrl) {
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

      if (completeness === 'PARTIAL' && !skipLegacyFallback && effectiveStopCode !== REASON_CODES.AUTH_EXPIRED && finalReasonCode !== REASON_CODES.LEGACY_MISMATCH) {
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
        const legacyResult = await tryLegacyMappingFetch({
          origin,
          conversationId,
          makeAuthInit,
          retryOpts,
          includeToolAndSystem,
          domTurnCount,
          maxPages,
          maxBytes,
          startTime
        });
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
        reasonCode: finalReasonCode,
        hasExplicitEnd,
        pageLog,
        v2PayloadKeys,
        ...(verificationLevel ? { verificationLevel } : {}),
        ...(unresolvedReason ? { reason: unresolvedReason } : {}),
        ...(apiStopInfo ? { apiStopInfo } : {}),
        ...(crossCheck ? { legacyCrossCheck: crossCheck } : {}),
        trace,
        warnings: allWarnings,
        branch: parsed.branch,
        branchCount: parsed.branchCount,
        alternateVersionsCount: parsed.alternateVersionsCount,
        roleCounts: parsed.roleCounts,
        dropLedger: parsed.dropLedger,
        contentTypesSeen: parsed.contentTypesSeen,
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
    if (signal?.aborted) throw err;
    if (err?.name === 'AbortError' && effectiveSignal.aborted) {
      emitLiveReport('api_timeout', { reasonCode: 'STAGE_TIMEOUT:api' });
      return {
        ok: false,
        code: 'STAGE_TIMEOUT:api',
        pageLog,
        v2PayloadKeys: latestPayloadKeys,
        trace,
        reason: `ChatGPT API phase timed out after ${apiTimeoutMs}ms.`
      };
    }
    if (err?.name === 'AbortError') throw err;
    if (err instanceof ChatGPTApiError) {
      if (err.code === 'CONVERSATION_CHANGED') throw err;
      emitLiveReport('api_error', { reasonCode: err.code });
      return {
        ok: false,
        code: err.status === 401 ? REASON_CODES.AUTH_EXPIRED : err.code,
        status: err.status,
        loggedOut: err.status === 401,
        pageLog,
        v2PayloadKeys: latestPayloadKeys,
        trace,
        reason: err.message
      };
    }
    emitLiveReport('api_error', { reasonCode: REASON_CODES.NETWORK_ERROR });
    return {
      ok: false,
      code: REASON_CODES.NETWORK_ERROR,
      pageLog,
      v2PayloadKeys: latestPayloadKeys,
      trace,
      reason: err instanceof Error ? err.message : 'ChatGPT API network error.'
    };
  } finally {
    if (apiTimer) clearTimeout(apiTimer);
    signal?.removeEventListener('abort', onExternalAbortForApi);
  }
}
