import { detectChatGPTState } from './detector.js';
import { Logger } from '../../shared/logger.js';

export function extractContentBlocksFromElement(element) {
  const blocks = [];
  const children = Array.from(element.children);
  if (children.length === 0) {
    const rawText = element.textContent?.trim() || '';
    if (rawText) {
      blocks.push({
        type: 'text',
        text: rawText
      });
    }
    return blocks;
  }
  for (const child of children) {
    const preEl = child.tagName === 'PRE' ? child : child.querySelector('pre');
    if (preEl) {
      const codeEl = preEl.querySelector('code');
      const codeContent = codeEl ? codeEl.textContent || '' : preEl.textContent || '';
      let language = '';
      if (codeEl) {
        const classNames = codeEl.className || '';
        const langMatch = classNames.match(/language-([a-zA-Z0-9_-]+)/);
        if (langMatch) {
          language = langMatch[1];
        }
      }
      if (!language) {
        const header = preEl.querySelector('.text-xs, div:first-child');
        if (header && header.textContent) {
          const langText = header.textContent.trim().toLowerCase();
          if (langText && !langText.includes('copy') && langText.length < 20) {
            language = langText;
          }
        }
      }
      if (codeContent.trim()) {
        blocks.push({
          type: 'code',
          language,
          code: codeContent.trim()
        });
      }
      continue;
    }
    if (child.tagName === 'IMG') {
      const src = child.getAttribute('src');
      if (src) {
        blocks.push({
          type: 'image',
          url: src,
          alt: child.getAttribute('alt') || undefined
        });
      }
      continue;
    }
    const imgEl = child.querySelector('img');
    if (imgEl) {
      const src = imgEl.getAttribute('src');
      if (src && !src.startsWith('data:image/svg+xml')) {
        blocks.push({
          type: 'image',
          url: src,
          alt: imgEl.getAttribute('alt') || undefined
        });
      }
    }
    const fileEl = child.closest('[data-testid^="attachment-"]') || child.querySelector('[data-testid^="attachment-"]');
    if (fileEl) {
      const name = fileEl.textContent?.trim() || 'attached_file';
      blocks.push({
        type: 'file',
        name
      });
      continue;
    }
    if (child.classList.contains('thought-details') || child.getAttribute('data-testid') === 'thought-block' || child.tagName === 'DETAILS') {
      continue;
    }
    const clone = child.cloneNode(true);
    clone.querySelectorAll('button, svg, [role="button"], .sr-only, details, [data-testid="thought-block"], .citation, sup').forEach(el => el.remove());
    const text = clone.textContent?.trim() || '';
    if (text) {
      blocks.push({
        type: 'text',
        text
      });
    }
  }
  if (blocks.length === 0) {
    const raw = element.textContent?.trim() || '';
    if (raw) {
      blocks.push({
        type: 'text',
        text: raw
      });
    }
  }
  return blocks;
}

import { ChatGPTCaptureStrategy } from './capture.js';
import { CaptureOrchestrator } from '../../core/capture/orchestrator.js';
import { attemptNetworkCapture } from './network-capture.js';
import { extractChatGPTConversationId } from './api-constants.js';
import { computeContentFingerprint, reindexMessages } from '../../core/capture/deduplication.js';
import { buildExtractionResult, COMPLETENESS, CAPTURE_METHOD } from '../../core/capture/result-contract.js';
import { computeRoleCounts } from '../../core/capture/role-counts.js';
import { verifyChatGPTCaptureAsync, buildChatGPTReportAsync } from '../../core/capture/verifier-client.js';
import { CHATGPT_TURN_SELECTORS } from './selectors.js';

function createConversationChangedError() {
  const err = new Error('ChatGPT conversation changed mid-capture; capture aborted to prevent mixing conversations.');
  err.name = 'ConversationChangedError';
  err.code = 'CONVERSATION_CHANGED';
  err.conversationChanged = true;
  return err;
}

function isSubsequenceInOrder(sourceMessages = [], mergedMessages = []) {
  const sourcePos = new Map();
  for (let i = 0; i < sourceMessages.length; i++) {
    const id = sourceMessages[i]?.id;
    if (id && !sourcePos.has(id)) sourcePos.set(id, i);
  }
  let lastPos = -1;
  for (const m of mergedMessages) {
    if (!m?.id || !sourcePos.has(m.id)) continue;
    const pos = sourcePos.get(m.id);
    if (pos < lastPos) return false;
    lastPos = pos;
  }
  return true;
}

export function mergeApiAndDomMessages(apiMessages = [], domMessages = []) {
  if (!Array.isArray(domMessages) || domMessages.length === 0) {
    return reindexMessages(apiMessages || []);
  }
  if (!Array.isArray(apiMessages) || apiMessages.length === 0) {
    return reindexMessages(domMessages);
  }

  const apiById = new Map();
  for (const m of apiMessages) {
    if (m?.id) apiById.set(m.id, m);
  }

  const firstSharedDomIdx = domMessages.findIndex(m => m?.id && apiById.has(m.id));
  if (firstSharedDomIdx !== -1) {
    // Preserve API spine order strictly: only prepend DOM-only turns that occurred BEFORE the first shared API id.
    // Never pull DOM-matched user turns ahead of API assistant turns (prevents role-grouping corruption).
    const seenIds = new Set();
    const merged = [];
    for (let i = 0; i < firstSharedDomIdx; i++) {
      const domMsg = domMessages[i];
      if (!domMsg || (domMsg.id && (apiById.has(domMsg.id) || seenIds.has(domMsg.id)))) continue;
      if (domMsg.id) seenIds.add(domMsg.id);
      merged.push(domMsg);
    }
    for (const apiMsg of apiMessages) {
      if (apiMsg?.id && seenIds.has(apiMsg.id)) continue;
      if (apiMsg?.id) seenIds.add(apiMsg.id);
      merged.push(apiMsg);
    }
    return reindexMessages(merged);
  }

  // Fallback: no shared message IDs (e.g., DOM used turn-index IDs). Match contiguous tail/head overlap.
  const domFps = domMessages.map(computeContentFingerprint);
  const apiFps = apiMessages.map(computeContentFingerprint);
  let overlap = 0;
  const maxK = Math.min(domFps.length, apiFps.length);
  for (let k = maxK; k >= 1; k--) {
    let matches = true;
    for (let j = 0; j < k; j++) {
      if (domFps[domFps.length - k + j] !== apiFps[j]) {
        matches = false;
        break;
      }
    }
    if (matches) {
      overlap = k;
      break;
    }
  }
  return reindexMessages([...domMessages.slice(0, domMessages.length - overlap), ...apiMessages]);
}

export async function extractChatGPTConversation(doc, options = {}) {
  const state = detectChatGPTState(doc);
  Logger.info('Extracting ChatGPT conversation', {
    isAvailable: state.isAvailable
  });
  let apiFallbackWarning = null;
  let partialApiResult = null;
  let knownFirstMessageId = options.knownFirstMessageId || null;
  const pageUrl = doc.location?.href || (typeof location !== 'undefined' ? location.href : '');
  const startConversationId = state.conversationId || extractChatGPTConversationId(pageUrl) || null;

  const scopedController = new AbortController();
  const externalSignal = options.signal || null;
  let conversationChanged = false;

  const onExternalAbort = () => scopedController.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      scopedController.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const checkConversationUnchanged = () => {
    if (!startConversationId) return true;
    const liveHref = doc.location?.href || (typeof location !== 'undefined' ? location.href : '');
    const liveId = extractChatGPTConversationId(liveHref);
    if (liveId !== startConversationId) {
      conversationChanged = true;
      scopedController.abort();
      return false;
    }
    return true;
  };

  const win = doc.defaultView || (typeof window !== 'undefined' ? window : null);
  const onPopState = () => checkConversationUnchanged();
  win?.addEventListener?.('popstate', onPopState);
  const navGuardTimer = startConversationId
    ? setInterval(checkConversationUnchanged, 100)
    : null;

  const guardedProgress = progress => {
    if (!checkConversationUnchanged()) return;
    options.onProgress?.(progress);
  };

  const domTurnCount = (() => {
    try {
      for (const sel of CHATGPT_TURN_SELECTORS) {
        const els = doc.querySelectorAll(sel);
        if (els && els.length > 0) return els.length;
      }
    } catch { /* ignore */ }
    return null;
  })();

  try {
    if (state.conversationId && !options.forceDom) {
      try {
        const networkResult = await attemptNetworkCapture(pageUrl, {
          fetchImpl: options.fetchImpl,
          onProgress: guardedProgress,
          signal: scopedController.signal,
          maxPages: options.maxPages,
          maxBytes: options.maxBytes,
          sleepFn: options.sleepFn,
          includeToolAndSystem: options.includeToolAndSystem,
          strictVerification: options.strictVerification,
          forceCrossCheck: Boolean(options.forceCrossCheck),
          deepVerifyTimeoutMs: options.deepVerifyTimeoutMs,
          apiTimeoutMs: options.apiTimeoutMs,
          onLiveReport: options.onLiveReport,
          domTurnCount,
          resumeFromCache: options.resumeFromCache,
          skipLegacyFallback: options.skipLegacyFallback ?? true,
          getCurrentUrl: () => doc.location?.href || ''
        });
        if (conversationChanged) {
          throw createConversationChangedError();
        }
        if (networkResult && networkResult.ok && networkResult.messages.length > 0) {
          // Never merge DOM into a finished API capture (COMPLETE, UNKNOWN, LEGACY_MISMATCH, or STAGE_TIMEOUT)
          const canFallbackToDom = networkResult.completeness === COMPLETENESS.PARTIAL
            && !options.skipDomFallback
            && networkResult.reasonCode !== 'AUTH_EXPIRED'
            && networkResult.reasonCode !== 'LEGACY_MISMATCH'
            && !String(networkResult.reasonCode || '').startsWith('STAGE_TIMEOUT:')
            && networkResult.hasExplicitEnd !== true
            && domTurnCount !== null;
          if (canFallbackToDom || (networkResult.reason === 'cursor_unresolved' && !options.skipDomFallback && networkResult.hasExplicitEnd !== true)) {
            Logger.info('[PHERO] ChatGPT API returned PARTIAL; falling back to DOM engine to merge older turns');
            partialApiResult = networkResult;
            apiFallbackWarning = networkResult.warnings?.[0] || 'ChatGPT API capture partial; fell back to DOM capture.';
          } else {
            Logger.info('[PHERO] Network capture succeeded', {
              totalMessages: networkResult.messages.length,
              completeness: networkResult.completeness,
              captureMethod: 'API'
            });
            knownFirstMessageId = networkResult.firstMessageId || knownFirstMessageId;
            const extracted = buildExtractionResult({
              conversation: {
                id: state.conversationId,
                title: networkResult.title || state.title || 'ChatGPT Conversation',
                sourceProvider: 'chatgpt',
                createdAt: Date.now(),
                messages: networkResult.messages,
                metadata: {
                  url: pageUrl,
                  totalDetectedTurns: networkResult.totalMessages,
                  extractedTurns: networkResult.messages.length,
                  isTruncated: networkResult.completeness !== COMPLETENESS.COMPLETE,
                  branches: networkResult.branchCount || 0,
                  branch: networkResult.branch || 'active',
                  alternateVersionsCount: networkResult.alternateVersionsCount ?? networkResult.branchCount ?? 0
                }
              },
              completeness: networkResult.completeness || COMPLETENESS.COMPLETE,
              reasonCode: networkResult.reasonCode || null,
              method: CAPTURE_METHOD.API,
              warnings: networkResult.warnings || [],
              branches: networkResult.branchCount || 0,
              branch: networkResult.branch || 'active',
              alternateVersionsCount: networkResult.alternateVersionsCount ?? networkResult.branchCount ?? 0,
              roleCounts: networkResult.roleCounts || null,
              verification: networkResult.verification || null,
              verificationReport: networkResult.verificationReport || null,
              verificationLevel: networkResult.verificationLevel || null,
              hasExplicitEnd: networkResult.hasExplicitEnd,
              pageLog: networkResult.pageLog || null,
              v2PayloadKeys: networkResult.v2PayloadKeys || null,
              methodRanges: networkResult.methodRanges || null,
              endpointVariant: networkResult.endpointVariant || null,
              pageCount: networkResult.pageCount ?? null,
              pageSizes: networkResult.pageSizes || null,
              elapsedMs: networkResult.elapsedMs ?? null,
              totalTurnsDetected: networkResult.totalMessages
            });
            // Keep rawMessages on non-enumerable or ephemeral property for on-demand Deep verify without bloating IPC payloads
            if (Array.isArray(networkResult.rawMessages)) {
              Object.defineProperty(extracted, '_rawMessagesForDeepVerify', {
                value: networkResult.rawMessages,
                enumerable: false,
                configurable: true
              });
              Object.defineProperty(extracted, '_currentNodeForDeepVerify', {
                value: networkResult.rawChain?.at(-1)?.id || networkResult.messages.at(-1)?.id || null,
                enumerable: false,
                configurable: true
              });
            }
            return extracted;
          }
        } else if (networkResult && networkResult.loggedOut) {
          apiFallbackWarning = 'ChatGPT session unavailable (you may be logged out); fell back to DOM capture.';
        } else if (networkResult && networkResult.reason && networkResult.code !== 'NO_CONVERSATION_ID') {
          apiFallbackWarning = `ChatGPT API capture unavailable (${networkResult.reason}); fell back to DOM capture.`;
        }
        if (!partialApiResult) {
          Logger.info('[PHERO] Network capture returned no data, falling back to DOM capture');
        }
      } catch (err) {
        if (conversationChanged || err?.code === 'CONVERSATION_CHANGED') {
          throw createConversationChangedError();
        }
        if (err?.name === 'AbortError') throw err;
        Logger.warn('[PHERO] Network capture failed, falling back to DOM capture');
      }
    }

    if (!checkConversationUnchanged()) {
      throw createConversationChangedError();
    }

    let apiStopLabel = null;
    if (partialApiResult) {
      const stopInfo = partialApiResult.apiStopInfo || null;
      apiStopLabel = stopInfo
        ? `API stopped at ${partialApiResult.messages.length}: ${stopInfo.code}`
        : `API stopped at ${partialApiResult.messages.length}: PARTIAL`;
      guardedProgress({
        messagesCaptured: partialApiResult.messages.length,
        apiCount: partialApiResult.messages.length,
        domCount: 0,
        progressLabel: `${partialApiResult.messages.length} msgs: ${partialApiResult.messages.length} API + 0 DOM`,
        method: 'DOM',
        stage: 'dom',
        statusText: apiStopLabel,
        apiStopInfo: stopInfo
      });
    }

    const strategy = new ChatGPTCaptureStrategy();
    const captureResult = await CaptureOrchestrator.executeCapture(doc, strategy, {
      providerId: 'chatgpt',
      conversationId: state.conversationId,
      title: partialApiResult?.title || state.title
    }, {
      skipIncompleteCheck: options.skipIncompleteCheck,
      scrollDelayMs: options.scrollDelayMs,
      quietTopMs: options.quietTopMs,
      seededQuietTopMs: options.seededQuietTopMs,
      maxNoProgressMs: options.maxNoProgressMs,
      onProgress: guardedProgress,
      signal: scopedController.signal,
      finishEarlySignal: options.finishEarlySignal || null,
      knownFirstMessageId,
      initialMessages: partialApiResult?.messages || [],
      apiCount: partialApiResult?.messages?.length || 0,
      apiStopLabel,
      apiStopInfo: partialApiResult?.apiStopInfo || null,
      stopAtMessageId: partialApiResult?.messages?.[0]?.id || null
    });

    if (conversationChanged || !checkConversationUnchanged()) {
      throw createConversationChangedError();
    }

    if (partialApiResult) {
      const domMessages = captureResult.conversation?.messages || [];
      const mergedMessages = mergeApiAndDomMessages(partialApiResult.messages, domMessages);
      const orderOk = isSubsequenceInOrder(partialApiResult.messages, mergedMessages);
      const apiIdSet = new Set((partialApiResult.messages || []).map(m => m?.id).filter(Boolean));
      const domOnlyCount = mergedMessages.filter(m => !apiIdSet.has(m?.id)).length;
      const methodRanges = [];
      if (domOnlyCount > 0) {
        methodRanges.push({ method: 'DOM', startIndex: 0, endIndex: domOnlyCount - 1, count: domOnlyCount });
      }
      if (partialApiResult.messages.length > 0) {
        methodRanges.push({
          method: partialApiResult.endpointVariant === 'legacy_mapping' ? 'API_LEGACY' : 'API_V2',
          startIndex: domOnlyCount,
          endIndex: Math.max(domOnlyCount, mergedMessages.length - 1),
          count: mergedMessages.length - domOnlyCount
        });
      }

      const roleCounts = computeRoleCounts([], mergedMessages);
      const domComplete = domMessages.length > 0 && (captureResult.completeness === COMPLETENESS.COMPLETE || captureResult.isComplete);
      const apiHeadParent = partialApiResult.rawChain?.[0]?.parent ?? null;
      // Only trust overlapProven computed strictly from raw DOM turns (never from the seeded initialMessages array)
      const hasOverlapWithApi = Boolean(captureResult.overlapProven);
      const domCoveredMissingHead = domComplete && domOnlyCount > 0 && hasOverlapWithApi;
      const stopReasonOverride = captureResult.reasonCode === 'DOM_NO_PROGRESS'
        ? 'DOM_NO_PROGRESS'
        : null;
      const mergedVerification = await verifyChatGPTCaptureAsync({
        rawChain: mergedMessages.map((m, i) => ({
          id: m.id,
          parent: i === 0
            ? (domCoveredMissingHead ? null : apiHeadParent)
            : mergedMessages[i - 1].id,
          create_time: m.timestamp,
          role: m.role
        })),
        messages: mergedMessages,
        roleCounts,
        hasPreviousPage: domCoveredMissingHead ? false : true,
        currentNode: partialApiResult.rawChain?.at(-1)?.id || mergedMessages.at(-1)?.id || null,
        domTurnCount,
        ...(stopReasonOverride ? { stopReasonCode: stopReasonOverride } : {})
      });
      // Append API/DOM boundary overlap check for diagnostics
      mergedVerification.checks.push({
        id: 'API_DOM_BOUNDARY',
        status: hasOverlapWithApi ? 'pass' : 'warning',
        reasonCode: hasOverlapWithApi ? 'OK' : 'BOUNDARY_UNVERIFIED',
        detail: hasOverlapWithApi
          ? `DOM range overlapped with API seed (${captureResult.overlapMode || 'proven'}).`
          : 'DOM range did not prove overlap with API seed.'
      });
      // Never upgrade a partial API capture to COMPLETE unless verification passes AND source subsequence order holds
      if (!orderOk) {
        mergedVerification.checks.push({
          id: 'ORDER_SUBSEQUENCE',
          status: 'fail',
          reasonCode: 'ORDER_BROKEN',
          detail: 'Post-merge order guard detected messages out of source API order.'
        });
        mergedVerification.status = COMPLETENESS.PARTIAL;
        mergedVerification.reasonCode = 'ORDER_BROKEN';
      }
      const completeness = mergedVerification.status;
      const finalReasonCode = !orderOk
        ? 'ORDER_BROKEN'
        : completeness === COMPLETENESS.COMPLETE
          ? 'OK'
          : captureResult.finishedEarly
            ? 'USER_FINISHED_EARLY'
            : (captureResult.reasonCode || mergedVerification.reasonCode);
      const mergedTrace = [
        ...(partialApiResult.trace || []),
        ...(apiStopLabel ? [{ at: Date.now(), stage: 'dom', page: partialApiResult.pageCount ?? null, code: partialApiResult.apiStopInfo?.code || 'PARTIAL', cursorState: partialApiResult.apiStopInfo?.cursorState || null, message: apiStopLabel }] : [])
      ];
      const mergedVerificationReport = await buildChatGPTReportAsync({
        verification: mergedVerification,
        messages: mergedMessages,
        roleCounts,
        pageCount: partialApiResult.pageCount ?? 1,
        pageSizes: partialApiResult.pageSizes || [],
        elapsedMs: partialApiResult.elapsedMs ?? 0,
        endpointVariant: domMessages.length > 0 ? `${partialApiResult.endpointVariant || 'v2_conversations'}+dom_merge` : (partialApiResult.endpointVariant || 'v2_conversations'),
        branch: partialApiResult.branch || 'active',
        alternateVersionsCount: partialApiResult.alternateVersionsCount ?? partialApiResult.branchCount ?? 0,
        methodRanges,
        method: domMessages.length > 0 ? 'merged' : CAPTURE_METHOD.API,
        apiStopInfo: partialApiResult.apiStopInfo || null,
        trace: mergedTrace
      });
      const warnings = completeness === COMPLETENESS.COMPLETE
        ? mergedVerification.checks.filter(c => c.status === 'warning').map(c => c.detail)
        : [captureResult.warning, ...(partialApiResult.warnings || []), ...mergedVerification.checks.filter(c => c.status === 'fail' || c.status === 'warning').map(c => c.detail)].filter(Boolean);

      return buildExtractionResult({
        conversation: {
          id: state.conversationId || partialApiResult.conversationId,
          title: partialApiResult.title || state.title || 'ChatGPT Conversation',
          sourceProvider: 'chatgpt',
          createdAt: Date.now(),
          messages: mergedMessages,
          metadata: {
            url: pageUrl,
            totalDetectedTurns: mergedMessages.length,
            extractedTurns: mergedMessages.length,
            isTruncated: completeness !== COMPLETENESS.COMPLETE,
            branches: partialApiResult.branchCount || 0,
            branch: partialApiResult.branch || 'active',
            alternateVersionsCount: partialApiResult.alternateVersionsCount ?? partialApiResult.branchCount ?? 0
          }
        },
        completeness,
        reasonCode: finalReasonCode,
        method: domMessages.length > 0 ? 'merged' : CAPTURE_METHOD.API,
        warnings,
        branches: partialApiResult.branchCount || 0,
        branch: partialApiResult.branch || 'active',
        alternateVersionsCount: partialApiResult.alternateVersionsCount ?? partialApiResult.branchCount ?? 0,
        roleCounts,
        verification: mergedVerification,
        verificationReport: mergedVerificationReport,
        apiStopInfo: partialApiResult.apiStopInfo || null,
        trace: mergedTrace,
        methodRanges,
        pageCount: partialApiResult.pageCount ?? null,
        pageSizes: partialApiResult.pageSizes || null,
        elapsedMs: partialApiResult.elapsedMs ?? null,
        totalTurnsDetected: mergedMessages.length
      });
    }

    const domRoleCounts = computeRoleCounts([], captureResult.conversation?.messages || []);
    const warnings = [captureResult.warning, apiFallbackWarning].filter(Boolean);
    const completeness = captureResult.completeness || (captureResult.isComplete ? COMPLETENESS.COMPLETE : COMPLETENESS.PARTIAL);
    const domMessages = captureResult.conversation?.messages || [];
    const domVerification = await verifyChatGPTCaptureAsync({
      rawChain: domMessages.map((m, i) => ({
        id: m.id,
        parent: i === 0 ? null : domMessages[i - 1].id,
        create_time: m.timestamp,
        role: m.role
      })),
      messages: domMessages,
      roleCounts: domRoleCounts,
      hasPreviousPage: completeness === COMPLETENESS.COMPLETE ? false : undefined,
      currentNode: domMessages.at(-1)?.id || null,
      domTurnCount
    });
    const domReasonCode = completeness === COMPLETENESS.COMPLETE
      ? 'OK'
      : captureResult.finishedEarly
        ? 'USER_FINISHED_EARLY'
        : (captureResult.reasonCode || domVerification.reasonCode);
    const domReport = await buildChatGPTReportAsync({
      verification: { ...domVerification, status: completeness, reasonCode: domReasonCode },
      messages: domMessages,
      roleCounts: domRoleCounts,
      pageCount: 0,
      pageSizes: [],
      elapsedMs: 0,
      endpointVariant: 'dom_scroll',
      methodRanges: [{ method: 'DOM', startIndex: 0, endIndex: Math.max(0, domMessages.length - 1), count: domMessages.length }],
      method: CAPTURE_METHOD.DOM
    });
    return buildExtractionResult({
      conversation: captureResult.conversation,
      completeness,
      reasonCode: domReasonCode,
      method: CAPTURE_METHOD.DOM,
      warnings,
      roleCounts: domRoleCounts,
      verification: { ...domVerification, status: completeness, reasonCode: domReasonCode },
      verificationReport: domReport,
      methodRanges: [{ method: 'DOM', startIndex: 0, endIndex: Math.max(0, domMessages.length - 1), count: domMessages.length }],
      totalTurnsDetected: captureResult.totalCaptured
    });
  } finally {
    if (navGuardTimer) clearInterval(navGuardTimer);
    win?.removeEventListener?.('popstate', onPopState);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}
