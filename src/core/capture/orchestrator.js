import { deduplicateMessagesWithAudit, reindexMessages } from './deduplication.js';
import { getScrollMetrics, getVisibleTurnRange, isHtmlElement } from './scroll-helper.js';
import { hasLoadingIndicator, computeStallTimeoutMs } from './wait-helper.js';
import { COMPLETENESS } from './result-contract.js';
import { Logger } from '../../shared/logger.js';

const DEFAULT_QUIET_TOP_MS = 60 * 1000;
const DEFAULT_MAX_NO_PROGRESS_MS = 30 * 60 * 1000;

export class CaptureOrchestrator {
  static async executeCapture(doc, strategy, meta, options = {}) {
    const startTime = Date.now();
    const onProgress = options.onProgress;
    const signal = options.signal || null;
    const knownFirstMessageId = options.knownFirstMessageId || null;
    const initialMessages = Array.isArray(options.initialMessages) ? options.initialMessages : [];
    const apiCount = options.apiCount ?? initialMessages.length;
    const stopAtMessageId = options.stopAtMessageId || (initialMessages.length > 0 ? initialMessages[0]?.id : null);
    const apiIdSet = new Set(initialMessages.map(m => m?.id).filter(Boolean));
    const maxAttempts = options.maxScrollAttempts ?? Infinity;
    const maxNoProgressMs = options.maxNoProgressMs ?? DEFAULT_MAX_NO_PROGRESS_MS;
    const baseWaitTime = options.scrollDelayMs !== undefined ? options.scrollDelayMs : 1500;
    const quietTopMs = options.quietTopMs !== undefined
      ? options.quietTopMs
      : (options.scrollDelayMs !== undefined && options.scrollDelayMs <= 100
          ? options.scrollDelayMs * 3
          : DEFAULT_QUIET_TOP_MS);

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

    const emitProgress = (messages, extra = {}) => {
      const total = Array.isArray(messages) ? messages.length : messages;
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
          ...extra
        });
        return;
      }
      onProgress?.({
        status: 'CAPTURING',
        messagesCaptured: total,
        method: 'DOM',
        stage: 'dom',
        elapsed: Date.now() - startTime,
        ...extra
      });
    };

    if (typeof strategy.hydrateEmptyShells === 'function') {
      await strategy.hydrateEmptyShells(doc, {
        timeoutMs: baseWaitTime === 0 ? 0 : Math.max(500, baseWaitTime),
        signal
      });
    }

    const visibleInitial = strategy.captureCurrentVisibleMessages(doc);
    let collectedMessages = initialMessages.length > 0
      ? deduplicateMessagesWithAudit(visibleInitial, initialMessages).messages
      : visibleInitial;
    let quietTopStartedAt = null;
    let reachedBeginning = false;
    let reachedStopId = false;
    let completenessState = 'RECOVERING';
    let cancelled = false;
    let customWarning = null;

    const hasReachedStopId = (batch = []) => {
      if (!stopAtMessageId) return false;
      // Only stop when the newly captured DOM batch actually contains older messages OR hits the stop ID directly
      return batch.some(m => m?.id === stopAtMessageId);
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
      return strategy.isAtBeginning(doc, collectedMessages, {
        knownFirstMessageId,
        quietTopElapsedMs: quietElapsed,
        quietTopMs
      });
    };

    if (checkBeginningProven()) {
      reachedBeginning = true;
      completenessState = COMPLETENESS.COMPLETE;
    }

    let attempts = 0;
    let sameStateCount = 0;
    let windowsCount = 1;
    let lastProgressAt = Date.now();
    emitProgress(collectedMessages);

    try {
      while (!reachedBeginning && attempts < maxAttempts) {
        if (signal?.aborted) {
          cancelled = true;
          completenessState = COMPLETENESS.PARTIAL;
          customWarning = `Capture cancelled by user. ${collectedMessages.length} messages captured.`;
          break;
        }

        if (sameStateCount >= 3 && typeof strategy.hasLoadMoreControl === 'function' && strategy.hasLoadMoreControl(doc)) {
          completenessState = COMPLETENESS.PARTIAL;
          customWarning = 'Load-more control remained visible without loading additional messages; capture may be partial.';
          break;
        }
        if (Date.now() - lastProgressAt >= maxNoProgressMs) {
          completenessState = COMPLETENESS.PARTIAL;
          customWarning = `Capture timed out after ${Math.round(maxNoProgressMs / 60000)} minutes with no progress.`;
          break;
        }

        attempts++;
        const activeContainer = refreshContainer();
        const beforeMetrics = getScrollMetrics(activeContainer, doc);
        const beforeTurnRange = getVisibleTurnRange(doc);
        const hadLoadingBefore = hasLoadingIndicator(doc);

        await strategy.scrollUp(activeContainer);

        const waitTime = computeStallTimeoutMs(baseWaitTime, sameStateCount, 8);
        const waitContext = {
          container: activeContainer,
          beforeScrollHeight: beforeMetrics.scrollHeight,
          hadLoadingBefore,
          signal
        };
        await strategy.waitForNewMessages(doc, beforeTurnRange, waitTime, waitContext);

        if (signal?.aborted) {
          cancelled = true;
          completenessState = COMPLETENESS.PARTIAL;
          customWarning = `Capture cancelled by user. ${collectedMessages.length} messages captured.`;
          break;
        }

        if (typeof strategy.hydrateEmptyShells === 'function') {
          await strategy.hydrateEmptyShells(doc, {
            timeoutMs: baseWaitTime === 0 ? 0 : Math.max(300, baseWaitTime),
            signal
          });
        }

        const currentContainer = refreshContainer();
        const afterMetrics = getScrollMetrics(currentContainer, doc);
        const currentTurnRange = getVisibleTurnRange(doc);
        const newBatch = strategy.captureCurrentVisibleMessages(doc);
        const mergeResult = deduplicateMessagesWithAudit(newBatch, collectedMessages);
        const addedCount = mergeResult.messages.length - collectedMessages.length;
        collectedMessages = mergeResult.messages;
        windowsCount++;
        emitProgress(collectedMessages);

        // Incremental stop condition: if we already held API messages older than the DOM tail and
        // the DOM batch just reached stopAtMessageId while adding older turns, we can finish early.
        if (stopAtMessageId && addedCount > 0 && hasReachedStopId(newBatch)) {
          reachedStopId = true;
          completenessState = COMPLETENESS.COMPLETE;
          break;
        }

        const scrolledTowardTop = beforeMetrics.isReverse
          ? afterMetrics.scrollTop < beforeMetrics.scrollTop - 1
          : afterMetrics.scrollTop < beforeMetrics.scrollTop - 1;
        const heightChanged = afterMetrics.scrollHeight !== beforeMetrics.scrollHeight;
        const rangeChanged = currentTurnRange.earliestTurnId !== beforeTurnRange.earliestTurnId ||
          currentTurnRange.totalTurnsInDom !== beforeTurnRange.totalTurnsInDom;

        if (addedCount > 0 || rangeChanged || heightChanged || scrolledTowardTop) {
          sameStateCount = 0;
          lastProgressAt = Date.now();
          if (addedCount > 0 || rangeChanged || heightChanged) {
            quietTopStartedAt = null;
          }
        } else {
          sameStateCount++;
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

        // At top without turn-0/1 marker: wait up to quietTopMs before declaring COMPLETE
        if (afterMetrics.isAtTop && quietTopStartedAt !== null) {
          const remainingQuiet = quietTopMs - (Date.now() - quietTopStartedAt);
          if (remainingQuiet > 0) {
            const sliceMs = Math.min(remainingQuiet, Math.max(baseWaitTime || 20, 50));
            await strategy.waitForNewMessages(doc, currentTurnRange, sliceMs, {
              container: currentContainer,
              beforeScrollHeight: afterMetrics.scrollHeight,
              hadLoadingBefore: hasLoadingIndicator(doc),
              signal
            });
            const afterQuietBatch = strategy.captureCurrentVisibleMessages(doc);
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
      totalCaptured: finalMessages.length,
      reachedStopId,
      warning,
      capturedWindowsCount: windowsCount
    };
  }
}