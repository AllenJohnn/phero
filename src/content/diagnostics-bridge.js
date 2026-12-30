import { checkSelectorHealth, getTurnElementsForProvider, PROVIDER_CONFIGS } from '../shared/selector-health.js';

export const scriptLoadedAt = Date.now();
let firstTurnObserver = null;
let firstTurnTimer = null;

export function stopFirstTurnObserver() {
  if (firstTurnTimer) {
    clearTimeout(firstTurnTimer);
    firstTurnTimer = null;
  }
  if (firstTurnObserver) {
    firstTurnObserver.disconnect();
    firstTurnObserver = null;
  }
}

export function sendTraceToBg(entry) {
  try {
    chrome?.runtime?.sendMessage?.({ type: 'PHERO_TRACE_LOG', entry })?.catch?.(() => {});
  } catch { /* ignore */ }
}

export function saveTabReportToBg(report) {
  try {
    chrome?.runtime?.sendMessage?.({ type: 'PHERO_SAVE_TAB_REPORT', report })?.catch?.(() => {});
  } catch { /* ignore */ }
}

export function runBackgroundSelectorHealth(providerId) {
  const cfg = PROVIDER_CONFIGS[providerId];
  if (!cfg || typeof document === 'undefined') return null;
  try {
    const debugParam = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('phero_debug') === '1';
    const health = checkSelectorHealth(document, providerId, { settledMs: Date.now() - scriptLoadedAt });
    health.verboseDebug = Boolean(debugParam);
    if (typeof window !== 'undefined') {
      window.__PHERO_SELECTOR_HEALTH__ = health;
    }
    try {
      chrome?.storage?.local?.set?.({ phero_selector_health: health });
    } catch { /* ignore */ }
    sendTraceToBg({
      stage: 'health',
      event: 'selector_health',
      provider: providerId,
      status: health.status,
      meta: { missing: health.missing || [], reasonCodes: health.reasonCodes || [] }
    });
    return health;
  } catch {
    return null;
  }
}

export function observeFirstTurnMount(providerId) {
  stopFirstTurnObserver();
  if (!providerId || typeof document === 'undefined' || !document.body) return;
  if (getTurnElementsForProvider(document, providerId).length > 0) {
    runBackgroundSelectorHealth(providerId);
    return;
  }
  const MutationObs = typeof MutationObserver !== 'undefined' ? MutationObserver : null;
  if (!MutationObs) return;
  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    stopFirstTurnObserver();
  };
  firstTurnObserver = new MutationObs(() => {
    if (typeof document === 'undefined' || !document.body) {
      stop();
      return;
    }
    if (getTurnElementsForProvider(document, providerId).length > 0) {
      runBackgroundSelectorHealth(providerId);
      stop();
    }
  });
  firstTurnObserver.observe(document.body, { childList: true, subtree: true });
  firstTurnTimer = setTimeout(() => {
    if (!stopped) {
      if (typeof document !== 'undefined' && document.body) {
        runBackgroundSelectorHealth(providerId);
      }
      stop();
    }
  }, 15000);
}
