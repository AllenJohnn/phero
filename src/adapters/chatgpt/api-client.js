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
  orderedHashesEqual
} from './api-legacy.js';
import { Logger } from '../../shared/logger.js';
import { recordSanitizedApiSample } from '../../shared/sample-sanitizer.js';

export { fetchChatGPTSessionToken };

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
    strictVerification = true,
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
      currentInterPageDelayMs = Math.min(
        maxInterPageDelayMs,
        Math.max(250, currentInterPageDelayMs * 2)
      );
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
      const oldestRawObj = orderedRaw[0] && typeof orderedRaw[0] === 'object' ? orderedRaw[0] : null;
      const newestRawObj = orderedRaw.length > 0 && typeof orderedRaw[orderedRaw.length - 1] === 'object' ? orderedRaw[orderedRaw.length - 1] : null;
      const pageInfoObj = firstData?.page_info && typeof firstData.page_info === 'object' && !Array.isArray(firstData.page_info)
        ? firstData.page_info
        : null;
      const v2PayloadKeys = {
        oldestMessageKeys: oldestRawObj ? Object.keys(oldestRawObj) : [],
        newestMessageKeys: newestRawObj ? Object.keys(newestRawObj) : [],
        pageInfoKeys: pageInfoObj ? Object.keys(pageInfoObj) : []
      };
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

      // Run independent cross-check against legacy GET /backend-api/conversation/{id}
      // whenever status is COMPLETE, or UNKNOWN due to HEAD_UNKNOWN/CHAIN_UNKNOWN (or forced on demand).
      const missingParentProof = completeness === 'UNKNOWN'
        && (finalReasonCode === REASON_CODES.HEAD_UNKNOWN || finalReasonCode === REASON_CODES.CHAIN_UNKNOWN);
      const shouldRunCrossCheck = completeness === 'COMPLETE' || missingParentProof || Boolean(options.forceCrossCheck);
      const shouldAttemptFetch = shouldRunCrossCheck && (strictVerification || Boolean(options.forceCrossCheck));

      if (!shouldRunCrossCheck) {
        crossCheck = {
          status: 'skipped',
          note: `not cross-checked (capture status ${completeness})`
        };
        verification.checks.push({
          id: 'LEGACY_CROSS_CHECK',
          status: 'unknown',
          reasonCode: REASON_CODES.NOT_CROSS_CHECKED,
          detail: `not cross-checked (capture status ${completeness}).`
        });
      } else if (!shouldAttemptFetch) {
        crossCheck = {
          status: 'skipped',
          note: 'not cross-checked (strict verification disabled)'
        };
        verification.checks.push({
          id: 'LEGACY_CROSS_CHECK',
          status: 'unknown',
          reasonCode: REASON_CODES.NOT_CROSS_CHECKED,
          detail: 'not cross-checked (strict verification disabled).'
        });
      } else {
        let ccRes = await fetchLegacyForCrossCheck({
          origin,
          conversationId,
          fetchImpl,
          makeAuthInit,
          signal
        });
        if (!ccRes.available) {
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
          const countsMatch = legacySummary && legacySummary.visibleCount === v2Summary.visibleCount;
          const firstMatch = legacySummary && legacySummary.firstVisibleIdHash === v2Summary.firstVisibleIdHash;
          const lastMatch = legacySummary && legacySummary.lastVisibleIdHash === v2Summary.lastVisibleIdHash;
          const fullOrderMatch = legacySummary && orderedHashesEqual(legacySummary.visibleIdHashes, v2Summary.visibleIdHashes);
          const tailMatchesCurrent = Boolean(legacySummary && legacySummary.tailMatchesCurrent && (!currentNode || legacySummary.tailNodeId === currentNode));

          if (legacySummary && countsMatch && firstMatch && lastMatch && fullOrderMatch) {
            const canUpgradeUnknown = missingParentProof
              && legacySummary.reachesRoot === true
              && tailMatchesCurrent;
            crossCheck = {
              status: 'verified',
              note: canUpgradeUnknown ? 'upgraded_via_legacy_proof' : 'cross-checked',
              apiVisibleCount: v2Summary.visibleCount,
              legacyVisibleCount: legacySummary.visibleCount,
              reachesRoot: Boolean(legacySummary.reachesRoot),
              tailMatchesCurrent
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
              detail: canUpgradeUnknown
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
            // Release legacy JSON immediately once verified
            ccRes = null;
          } else if (legacySummary && legacySummary.visibleCount > v2Summary.visibleCount) {
            // Legacy has more visible messages: flag initial PARTIAL (LEGACY_MISMATCH), merge/replace from legacy, and re-verify
            const legacyDataRef = ccRes.data;
            ccRes = null;
            pushTrace({
              stage: 'legacy_cross_check',
              page: pageCount,
              status: 200,
              code: REASON_CODES.LEGACY_MISMATCH,
              cursorState: null,
              message: `LEGACY_MISMATCH: API had ${v2Summary.visibleCount} visible turns, legacy had ${legacySummary.visibleCount}; merging from legacy`
            });
            const mergeCrossCheck = {
              status: 'merged_from_legacy',
              initialStatus: 'PARTIAL',
              initialReasonCode: REASON_CODES.LEGACY_MISMATCH,
              apiVisibleCount: v2Summary.visibleCount,
              legacyVisibleCount: legacySummary.visibleCount,
              note: 'merged from longer legacy response after LEGACY_MISMATCH'
            };
            const mergedLegacyResult = await buildLegacyMappingResult({
              legacyData: legacyDataRef,
              conversationId,
              includeToolAndSystem,
              domTurnCount,
              maxPages,
              maxBytes,
              startTime,
              crossCheck: mergeCrossCheck
            });
            const mergedChecks = [
              ...(mergedLegacyResult.verification?.checks || []),
              {
                id: 'LEGACY_CROSS_CHECK',
                status: 'warning',
                reasonCode: REASON_CODES.LEGACY_MISMATCH,
                detail: `LEGACY_MISMATCH: API v2 had ${v2Summary.visibleCount} visible turns, legacy had ${legacySummary.visibleCount}; merged from legacy and re-verified.`
              }
            ];
            return {
              ...mergedLegacyResult,
              legacyCrossCheck: mergeCrossCheck,
              v2PayloadKeys,
              trace,
              warnings: [
                ...mergedLegacyResult.warnings,
                `LEGACY_MISMATCH: API v2 had ${v2Summary.visibleCount} visible turns, legacy had ${legacySummary.visibleCount}; merged from legacy and re-verified.`
              ],
              verification: {
                ...mergedLegacyResult.verification,
                checks: mergedChecks
              },
              verificationReport: {
                ...mergedLegacyResult.verificationReport,
                crossCheck: mergeCrossCheck,
                v2PayloadKeys,
                checks: mergedChecks,
                trace
              }
            };
          } else {
            // Mismatch (different hashes/order or shorter legacy) -> PARTIAL (LEGACY_MISMATCH)
            ccRes = null;
            crossCheck = {
              status: 'mismatch',
              apiVisibleCount: v2Summary.visibleCount,
              legacyVisibleCount: legacySummary?.visibleCount ?? null,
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
                  detail: `LEGACY_MISMATCH: API v2 (${v2Summary.visibleCount} visible) did not match legacy (${legacySummary?.visibleCount ?? 'invalid'} visible) ordered id hashes.`
                }
              ]
            };
            completeness = 'PARTIAL';
            finalReasonCode = REASON_CODES.LEGACY_MISMATCH;
            extraWarnings.push(
              `LEGACY_MISMATCH: API v2 (${v2Summary.visibleCount} visible) did not match legacy (${legacySummary?.visibleCount ?? 'invalid'} visible).`
            );
          }
        }
      }

      const elapsedMs = Date.now() - startTime;
      const visibleCount = parsed.roleCounts?.visibleTurns ?? parsed.messages.length;
      const methodRanges = [{ method: 'API_V2', startIndex: 0, endIndex: Math.max(0, visibleCount - 1), count: visibleCount }];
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
        trace
      });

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
        ...(unresolvedReason ? { reason: unresolvedReason } : {}),
        ...(apiStopInfo ? { apiStopInfo } : {}),
        ...(crossCheck ? { legacyCrossCheck: crossCheck } : {}),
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
