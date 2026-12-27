import { deduplicateMessagesWithAudit, reindexMessages, computeContentFingerprint } from './deduplication.js';
import { getScrollMetrics, getVisibleTurnRange, isHtmlElement } from './scroll-helper.js';
import { hasLoadingIndicator, computeStallTimeoutMs } from './wait-helper.js';
import { COMPLETENESS } from './result-contract.js';
import { Logger } from '../../shared/logger.js';

export const DEFAULT_QUIET_TOP_MS = 60 * 1000;
export const SEEDED_QUIET_TOP_MS = 15 * 1000;
export const DEFAULT_MAX_NO_PROGRESS_MS = 30 * 60 * 1000;
export const SEEDED_MAX_NO_PROGRESS_MS = 3 * 60 * 1000;

/**
 * Computes a short privacy-safe FNV-1a hash of role + normalized message content.
 * Only hashes are retained; raw message text is never stored.
 */
export function hashMessageRoleAndContent(msg) {
  if (!msg) return '';
  const fp = computeContentFingerprint({
    role: msg.role || 'unknown',
    content: Array.isArray(msg.content) ? msg.content : []
  });
  let h = 2166136261;
  for (let i = 0; i < fp.length; i++) {
    h ^= fp.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `${msg.role || 'unknown'}:${(h >>> 0).toString(16).padStart(8, '0')}`;
}

/**
 * Checks whether a DOM batch overlaps with the seeded API range by exact ID
 * or fallback contiguous match on role + content hash + order.
 */
export function detectSeedOverlap(domBatch = [], apiIdSet = new Set(), apiHashes = [], apiHashCounts = new Map()) {
  if (!Array.isArray(domBatch) || domBatch.length === 0) {
    return { matched: false, mode: null };
  }
  if (apiIdSet.size > 0 && domBatch.some(m => m?.id && apiIdSet.has(m.id))) {
    return { matched: true, mode: 'id' };
  }
  if (apiHashes.length === 0) {
    return { matched: false, mode: null };
  }
  const domHashes = domBatch.map(hashMessageRoleAndContent);
  // Require a contiguous sequence of >= 2 matching hashes in order
  if (domHashes.length >= 2 && apiHashes.length >= 2) {
    for (let i = 0; i <= domHashes.length - 2; i++) {
      const h0 = domHashes[i];
      const h1 = domHashes[i + 1];
      if (!h0 || !h1) continue;
      for (let j = 0; j <= apiHashes.length - 2; j++) {
        if (apiHashes[j] === h0 && apiHashes[j + 1] === h1) {
          return { matched: true, mode: 'role_text_hash_order' };
        }
      }
    }
  }
  // Single-message unique hash match fallback
  for (const h of domHashes) {
    if (h && apiHashCounts.get(h) === 1) {
      return { matched: true, mode: 'role_text_hash_unique' };
    }
  }
  return { matched: false, mode: null };
}

function createCombinedAbortSignal(signalA, signalB) {
  if (!signalA) return { signal: signalB, cleanup: () => {} };
  if (!signalB) return { signal: signalA, cleanup: () => {} };
  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort();
  if (signalA.aborted || signalB.aborted) {
    ctrl.abort();
    return { signal: ctrl.signal, cleanup: () => {} };
  }
  signalA.addEventListener('abort', onAbort, { once: true });
  signalB.addEventListener('abort', onAbort, { once: true });
  return {
    signal: ctrl.signal,
    cleanup: () => {
      signalA.removeEventListener('abort', onAbort);
      signalB.removeEventListener('abort', onAbort);
    }
  };
}

export class CaptureOrchestrator {
  static async executeCapture(doc, strategy, meta, options = {}) {
    const startTime = Date.now();
    const onProgress = options.onProgress;
    const signal = options.signal || null;
    const finishEarlySignal = options.finishEarlySignal || null;
    const { signal: waitSignal, cleanup: cleanupCombinedSignal } = createCombinedAbortSignal(signal, finishEarlySignal);

    const knownFirstMessageId = options.knownFirstMessageId || null;
    const initialMessages = Array.isArray(options.initialMessages) ? options.initialMessages : [];
    const isSeeded = initialMessages.length > 0 || (options.apiCount ?? 0) > 0;
    const apiCount = options.apiCount ?? initialMessages.length;
    const apiStopLabel = options.apiStopLabel || null;
    const apiStopInfo = options.apiStopInfo || null;
    const stopAtMessageId = options.stopAtMessageId || (initialMessages.length > 0 ? initialMessages[0]?.id : null);
    const apiIdSet = new Set(initialMessages.map(m => m?.id).filter(Boolean));
    const apiHashes = initialMessages.map(hashMessageRoleAndContent);
    const apiHashCounts = new Map();
    for (const h of apiHashes) {
      if (!h) continue;
      apiHashCounts.set(h, (apiHashCounts.get(h) || 0) + 1);
    }

    const maxAttempts = options.maxScrollAttempts ?? Infinity;
    const maxNoProgressMs = options.maxNoProgressMs !== undefined
      ? options.maxNoProgressMs
      : (isSeeded ? SEEDED_MAX_NO_PROGRESS_MS : DEFAULT_MAX_NO_PROGRESS_MS);
    const baseWaitTime = options.scrollDelayMs !== undefined ? options.scrollDelayMs : 1500;
    const fastTestMode = options.scrollDelayMs !== undefined && options.scrollDelayMs <= 100;

    const pureDomQuietTopMs = options.quietTopMs !== undefined
      ? options.quietTopMs
      : (fastTestMode ? baseWaitTime * 3 : DEFAULT_QUIET_TOP_MS);
    const seededQuietTopMs = options.seededQuietTopMs !== undefined
      ? options.seededQuietTopMs
      : (options.quietTopMs !== undefined
          ? Math.min(options.quietTopMs, SEEDED_QUIET_TOP_MS)
          : (fastTestMode ? baseWaitTime * 2 : SEEDED_QUIET_TOP_MS));

    Logger.info(`Starting capture orchestrator for ${meta.providerId}`);
    let scrollContainer = strategy.getScrollContainer(doc);
    let originalScrollTop = 0;
    let originalScrollLeft = 0;
    const activeElement = doc.activeElement;
    if (isHtmlElement(scrollContainer)) {
      originalScrollTop = scrollContainer.scrollTop;
      originalScrollLeft = scrollContainer.scrollLeft;
    } else if (typeof window !== 'undefined') {
      originalScrollTop = window.scrollY || doc.documentElement.scrollTop || 0;
      originalScrollLeft = window.scrollX || doc.documentElement.scrollLeft || 0;
    }

    const refreshContainer = () => {
      if (isHtmlElement(scrollContainer) && (!scrollContainer.isConnected || scrollContainer.scrollHeight <= scrollContainer.clientHeight)) {
        scrollContainer = strategy.getScrollContainer(doc);
      }
      return scrollContainer;
    };

    let overlapProven = false;
    let overlapMode = null;
    const updateOverlap = batch => {
      if (!isSeeded || overlapProven) return;
      const res = detectSeedOverlap(batch, apiIdSet, apiHashes, apiHashCounts);
      if (res.matched) {
        overlapProven = true;
        overlapMode = res.mode;
      }
    };

    const getEffectiveQuietTopMs = () => (isSeeded && overlapProven ? seededQuietTopMs : pureDomQuietTopMs);

    const emitProgress = (messages, extra = {}) => {
      const total = Array.isArray(messages) ? messages.length : messages;
      const baseExtra = {
        ...(apiStopLabel && !extra.statusText ? { statusText: apiStopLabel } : {}),
        ...(apiStopInfo ? { apiStopInfo } : {}),
        ...(isSeeded ? { overlapProven, overlapMode } : {}),
        ...extra
      };
      if (apiCount > 0 && Array.isArray(messages)) {
        const domCount = messages.filter(m => !m?.id || !apiIdSet.has(m.id)).length;
        const mergedTotal = apiCount + domCount;
        onProgress?.({
          status: 'CAPTURING',
          messagesCaptured: mergedTotal,
          apiCount,
          domCount,
          progressLabel: `${mergedTotal} msgs: ${apiCount} API + ${domCount} DOM`,
          method: 'DOM',
          stage: 'dom',
          elapsed: Date.now() - startTime,
          ...baseExtra
        });
        return;
      }
      onProgress?.({
        status: 'CAPTURING',
        messagesCaptured: total,
        method: 'DOM',
        stage: 'dom',
        elapsed: Date.now() - startTime,
        ...baseExtra
      });
    };

    if (typeof strategy.hydrateEmptyShells === 'function') {
      await strategy.hydrateEmptyShells(doc, {
        timeoutMs: baseWaitTime === 0 ? 0 : Math.max(500, baseWaitTime),
        signal: waitSignal
      });
    }

    const visibleInitial = strategy.captureCurrentVisibleMessages(doc);
    updateOverlap(visibleInitial);
    let collectedMessages = initialMessages.length > 0
      ? deduplicateMessagesWithAudit(visibleInitial, initialMessages).messages
      : visibleInitial;
    let quietTopStartedAt = null;
    let reachedBeginning = false;
    let reachedStopId = false;
    let completenessState = 'RECOVERING';
    let cancelled = false;
    let finishedEarly = false;
    let reasonCode = null;
    let customWarning = null;

    const hasReachedStopId = (batch = []) => {
      if (!stopAtMessageId) return false;
      if (batch.some(m => m?.id === stopAtMessageId)) return true;
      return false;
    };

    const checkBeginningProven = () => {
      const container = refreshContainer();
      const metrics = getScrollMetrics(container, doc);
      if (!metrics.isAtTop) {
        quietTopStartedAt = null;
        return false;
      }
      const loadingNow = hasLoadingIndicator(doc);
      if (loadingNow) {
        quietTopStartedAt = null;
        return false;
      }
      if (typeof strategy.hasLoadMoreControl === 'function' && strategy.hasLoadMoreControl(doc)) {
        quietTopStartedAt = null;
        return false;
      }
      if (typeof strategy.hasProvenBeginningMarker === 'function' &&
          strategy.hasProvenBeginningMarker(doc, collectedMessages, knownFirstMessageId)) {
        return true;
      }
      if (quietTopStartedAt === null) {
        quietTopStartedAt = Date.now();
      }
      const quietElapsed = Date.now() - quietTopStartedAt;
      const effectiveQuiet = getEffectiveQuietTopMs();
      return strategy.isAtBeginning(doc, collectedMessages, {
        knownFirstMessageId,
        quietTopElapsedMs: quietElapsed,
        quietTopMs: effectiveQuiet
      });
    };

    if (finishEarlySignal?.aborted) {
      finishedEarly = true;
      reasonCode = 'USER_FINISHED_EARLY';
      completenessState = COMPLETENESS.PARTIAL;
      customWarning = `Capture finished early by user. ${collectedMessages.length} messages captured.`;
    } else if (checkBeginningProven()) {
      reachedBeginning = true;
      completenessState = COMPLETENESS.COMPLETE;
    }

    let attempts = 0;
    let sameStateCount = 0;
    let windowsCount = 1;
    let lastProgressAt = Date.now();
    emitProgress(collectedMessages);

    try {
      while (!reachedBeginning && !finishedEarly && attempts < maxAttempts) {
        if (signal?.aborted) {
          cancelled = true;
          completenessState = COMPLETENESS.PARTIAL;
          customWarning = `Capture cancelled by user. ${collectedMessages.length} messages captured.`;
          break;
        }
        if (finishEarlySignal?.aborted) {
          finishedEarly = true;
          reasonCode = 'USER_FINISHED_EARLY';
          completenessState = COMPLETENESS.PARTIAL;
          customWarning = `Capture finished early by user. ${collectedMessages.length} messages captured.`;
          break;
        }

        if (sameStateCount >= 3 && typeof strategy.hasLoadMoreControl === 'function' && strategy.hasLoadMoreControl(doc)) {
          completenessState = COMPLETENESS.PARTIAL;
          customWarning = 'Load-more control remained visible without loading additional messages; capture may be partial.';
          break;
        }
        if (Date.now() - lastProgressAt >= maxNoProgressMs) {
          completenessState = COMPLETENESS.PARTIAL;
          reasonCode = isSeeded ? 'DOM_NO_PROGRESS' : null;
          customWarning = isSeeded
            ? `Reached the ${Math.max(1, Math.round(maxNoProgressMs / 60000))}-minute limit without loading older messages.`
            : `Capture timed out after ${Math.round(maxNoProgressMs / 60000)} minutes with no progress.`;
          break;
        }

        attempts++;
        const activeContainer = refreshContainer();
        const beforeMetrics = getScrollMetrics(activeContainer, doc);
        const beforeTurnRange = getVisibleTurnRange(doc);
        const hadLoadingBefore = hasLoadingIndicator(doc);

        if (quietTopStartedAt === null) {
          await strategy.scrollUp(activeContainer);
          const waitTime = beforeMetrics.isAtTop
            ? Math.max(baseWaitTime, 50)
            : computeStallTimeoutMs(baseWaitTime, sameStateCount, 8);
          await strategy.waitForNewMessages(doc, beforeTurnRange, waitTime, {
            container: activeContainer,
            beforeScrollHeight: beforeMetrics.scrollHeight,
            hadLoadingBefore,
            signal: waitSignal
          });
        }

        if (signal?.aborted) {
          cancelled = true;
          completenessState = COMPLETENESS.PARTIAL;
          customWarning = `Capture cancelled by user. ${collectedMessages.length} messages captured.`;
          break;
        }
        if (finishEarlySignal?.aborted) {
          finishedEarly = true;
          reasonCode = 'USER_FINISHED_EARLY';
          completenessState = COMPLETENESS.PARTIAL;
          customWarning = `Capture finished early by user. ${collectedMessages.length} messages captured.`;
          break;
        }

        if (typeof strategy.hydrateEmptyShells === 'function') {
          await strategy.hydrateEmptyShells(doc, {
            timeoutMs: baseWaitTime === 0 ? 0 : Math.max(300, baseWaitTime),
            signal: waitSignal
          });
        }

        const currentContainer = refreshContainer();
        const afterMetrics = getScrollMetrics(currentContainer, doc);
        const currentTurnRange = getVisibleTurnRange(doc);
        const newBatch = strategy.captureCurrentVisibleMessages(doc);
        updateOverlap(newBatch);
        const mergeResult = deduplicateMessagesWithAudit(newBatch, collectedMessages);
        const addedCount = mergeResult.messages.length - collectedMessages.length;
        collectedMessages = mergeResult.messages;
        windowsCount++;
        if (!afterMetrics.isAtTop || quietTopStartedAt === null) {
          emitProgress(collectedMessages);
        }

        // Incremental stop condition: if we already held API messages older than the DOM tail and
        // the DOM batch just reached stopAtMessageId while adding older turns, we can finish early.
        if (stopAtMessageId && addedCount > 0 && hasReachedStopId(newBatch)) {
          reachedStopId = true;
          completenessState = COMPLETENESS.COMPLETE;
          break;
        }

        const scrolledTowardTop = afterMetrics.scrollTop < beforeMetrics.scrollTop - 1;
        const heightChanged = afterMetrics.scrollHeight !== beforeMetrics.scrollHeight;
        const rangeChanged = currentTurnRange.earliestTurnId !== beforeTurnRange.earliestTurnId ||
          currentTurnRange.totalTurnsInDom !== beforeTurnRange.totalTurnsInDom;

        const madeDomProgress = addedCount > 0 || rangeChanged || heightChanged;
        if (madeDomProgress || scrolledTowardTop) {
          sameStateCount = 0;
          lastProgressAt = Date.now();
          if (madeDomProgress) {
            quietTopStartedAt = null;
          }
        } else {
          sameStateCount++;
        }

        // If new turns just arrived, check only explicit beginning markers before scrolling again
        // (avoids starting the quiet-top wait prematurely and skipping the next scroll trigger).
        if (madeDomProgress) {
          if (typeof strategy.hasProvenBeginningMarker === 'function' &&
              strategy.hasProvenBeginningMarker(doc, collectedMessages, knownFirstMessageId)) {
            reachedBeginning = true;
            completenessState = COMPLETENESS.COMPLETE;
            break;
          }
          continue;
        }

        if (checkBeginningProven()) {
          reachedBeginning = true;
          completenessState = COMPLETENESS.COMPLETE;
          break;
        }

        // Handle explicit non-top dead-end stall (e.g. broken scroll container or explicit finite cap)
        if (!afterMetrics.isAtTop && sameStateCount >= 3) {
          Logger.warn('[PHERO] Scrolling stalled mid-conversation.');
          completenessState = COMPLETENESS.PARTIAL;
          break;
        }

        // At top without turn-0/1 marker: wait up to effective quietTopMs with 1s countdown updates
        if (afterMetrics.isAtTop && quietTopStartedAt !== null) {
          const effectiveQuietTopMs = getEffectiveQuietTopMs();
          const remainingQuiet = effectiveQuietTopMs - (Date.now() - quietTopStartedAt);
          if (remainingQuiet > 0) {
            const secondsLeft = Math.max(1, Math.ceil(remainingQuiet / 1000));
            emitProgress(collectedMessages, {
              atTopWaiting: true,
              quietRemainingMs: remainingQuiet,
              statusText: `Reached the top. Confirming nothing older loads (${secondsLeft}s left)`
            });
            const sliceMs = fastTestMode
              ? Math.min(remainingQuiet, Math.max(baseWaitTime || 20, 50))
              : Math.min(remainingQuiet, 1000);
            await strategy.waitForNewMessages(doc, currentTurnRange, sliceMs, {
              container: currentContainer,
              beforeScrollHeight: afterMetrics.scrollHeight,
              hadLoadingBefore: hasLoadingIndicator(doc),
              signal: waitSignal
            });
            if (signal?.aborted) {
              cancelled = true;
              completenessState = COMPLETENESS.PARTIAL;
              customWarning = `Capture cancelled by user. ${collectedMessages.length} messages captured.`;
              break;
            }
            if (finishEarlySignal?.aborted) {
              finishedEarly = true;
              reasonCode = 'USER_FINISHED_EARLY';
              completenessState = COMPLETENESS.PARTIAL;
              customWarning = `Capture finished early by user. ${collectedMessages.length} messages captured.`;
              break;
            }
            const afterQuietBatch = strategy.captureCurrentVisibleMessages(doc);
            updateOverlap(afterQuietBatch);
            const quietMerge = deduplicateMessagesWithAudit(afterQuietBatch, collectedMessages);
            if (quietMerge.messages.length > collectedMessages.length) {
              collectedMessages = quietMerge.messages;
              quietTopStartedAt = null;
              lastProgressAt = Date.now();
              emitProgress(collectedMessages);
            } else if (checkBeginningProven()) {
              reachedBeginning = true;
              completenessState = COMPLETENESS.COMPLETE;
              break;
            }
          } else if (checkBeginningProven()) {
            reachedBeginning = true;
            completenessState = COMPLETENESS.COMPLETE;
            break;
          }
        }
      }

      if (completenessState === 'RECOVERING') {
        completenessState = attempts >= maxAttempts ? COMPLETENESS.PARTIAL : COMPLETENESS.UNKNOWN;
      }
    } catch (err) {
      Logger.error('Error during capture orchestrator execution', err);
      completenessState = collectedMessages.length > 0 ? COMPLETENESS.PARTIAL : COMPLETENESS.UNKNOWN;
    } finally {
      cleanupCombinedSignal();
      try {
        const restorationContainer = refreshContainer();
        if (isHtmlElement(restorationContainer)) {
          restorationContainer.scrollTop = originalScrollTop;
          restorationContainer.scrollLeft = originalScrollLeft;
        } else if (typeof window !== 'undefined') {
          window.scrollTo(originalScrollLeft, originalScrollTop);
        }
        if (activeElement && typeof activeElement.focus === 'function') activeElement.focus();
      } catch {}
    }

    const finalMessages = reindexMessages(collectedMessages);
    const isComplete = completenessState === COMPLETENESS.COMPLETE;
    const warning = customWarning || (!isComplete && finalMessages.length > 0
      ? `Some earlier messages couldn't be retrieved. ${finalMessages.length} messages were captured.`
      : undefined);

    return {
      conversation: {
        id: meta.conversationId,
        title: meta.title || 'Conversation',
        sourceProvider: meta.providerId,
        createdAt: Date.now(),
        messages: finalMessages,
        metadata: {
          url: doc.location?.href,
          totalDetectedTurns: finalMessages.length,
          extractedTurns: finalMessages.length,
          isTruncated: !isComplete
        }
      },
      completeness: completenessState,
      completenessState,
      captureMethod: 'DOM_VIRTUALIZATION',
      isComplete,
      cancelled,
      finishedEarly,
      ...(reasonCode ? { reasonCode } : {}),
      overlapProven,
      overlapMode,
      totalCaptured: finalMessages.length,
      reachedStopId,
      warning,
      capturedWindowsCount: windowsCount
    };
  }
}
