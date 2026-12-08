import { getScrollMetrics, getVisibleTurnRange } from './scroll-helper.js';
import { CHATGPT_LOADING_SELECTORS } from '../../adapters/chatgpt/selectors.js';

export function hasLoadingIndicator(doc, selectors = CHATGPT_LOADING_SELECTORS) {
  if (!doc || !selectors?.length) return false;
  try {
    return Boolean(doc.querySelector(selectors.join(', ')));
  } catch {
    return false;
  }
}

export function computeStallTimeoutMs(baseWaitMs, consecutiveStalls = 0, maxMultiplier = 8) {
  if (!baseWaitMs || baseWaitMs <= 0) return 0;
  const multiplier = Math.min(maxMultiplier, Math.max(1, consecutiveStalls + 1));
  return baseWaitMs * multiplier;
}

/**
 * Waits for a real DOM/scroll condition rather than a fixed sleep:
 * - New turn IDs appeared (or earliestTurnId changed)
 * - Container scrollHeight changed
 * - Loading indicator disappeared
 * Falls back cleanly on timeout or AbortSignal.
 */
export function waitForCaptureCondition(doc, {
  container = null,
  beforeTurnRange = { turnIds: [], earliestTurnId: 'none', totalTurnsInDom: 0 },
  beforeScrollHeight = 0,
  hadLoadingBefore = false,
  timeoutMs = 1500,
  pollIntervalMs = 120,
  loadingSelectors = CHATGPT_LOADING_SELECTORS,
  getTurnRangeFn = getVisibleTurnRange,
  signal = null
} = {}) {
  return new Promise(resolve => {
    if (signal?.aborted) {
      resolve({ progressed: false, reason: 'aborted' });
      return;
    }

    const beforeIdsSet = new Set(beforeTurnRange?.turnIds || []);
    let settled = false;
    let timeoutId = null;
    let pollId = null;
    let observer = null;

    const cleanup = result => {
      if (settled) return;
      settled = true;
      if (timeoutId) clearTimeout(timeoutId);
      if (pollId) clearInterval(pollId);
      if (observer) observer.disconnect();
      signal?.removeEventListener('abort', onAbort);
      resolve(result);
    };

    const onAbort = () => cleanup({ progressed: false, reason: 'aborted' });
    signal?.addEventListener('abort', onAbort, { once: true });

    const check = () => {
      const currentRange = getTurnRangeFn(doc);
      if (
        currentRange.earliestTurnId !== 'none' &&
        (currentRange.earliestTurnId !== beforeTurnRange.earliestTurnId ||
          currentRange.totalTurnsInDom > beforeTurnRange.totalTurnsInDom ||
          currentRange.turnIds.some(id => !beforeIdsSet.has(id)))
      ) {
        cleanup({ progressed: true, reason: 'turns' });
        return true;
      }

      const currentHeight = getScrollMetrics(container, doc).scrollHeight;
      if (beforeScrollHeight > 0 && currentHeight !== beforeScrollHeight) {
        cleanup({ progressed: true, reason: 'scrollHeight' });
        return true;
      }

      if (hadLoadingBefore && !hasLoadingIndicator(doc, loadingSelectors)) {
        cleanup({ progressed: true, reason: 'loading_cleared' });
        return true;
      }

      return false;
    };

    if (check()) return;

    const MutationObs = doc.defaultView?.MutationObserver || globalThis.MutationObserver;
    if (MutationObs && doc.body) {
      observer = new MutationObs(() => {
        check();
      });
      observer.observe(doc.body, { childList: true, subtree: true, attributes: true });
    }

    const effectivePoll = Math.max(15, Math.min(pollIntervalMs, Math.max(15, timeoutMs)));
    if (timeoutMs > 0) {
      pollId = setInterval(check, effectivePoll);
    }

    timeoutId = setTimeout(() => {
      cleanup({ progressed: false, reason: 'timeout' });
    }, Math.max(0, timeoutMs));
  });
}
