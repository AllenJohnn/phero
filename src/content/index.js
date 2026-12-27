import { AdapterRegistry } from '../adapters/registry.js';
import { resetDiagnostics } from '../adapters/chatgpt/diagnostics.js';
import { extractChatGPTConversationId } from '../adapters/chatgpt/api-constants.js';
import { mountFloatingPill } from '../ui/floating-action/mount.js';
import { InjectionCoordinator } from './injection-coordinator.js';
import { Logger } from '../shared/logger.js';
import { getSettings } from '../core/storage/settings.js';
import { checkSelectorHealth, getTurnElementsForProvider, PROVIDER_CONFIGS } from '../shared/selector-health.js';
import {
  getLastSanitizedApiSample,
  sanitizeDomTurnMarkup
} from '../shared/sample-sanitizer.js';
import {
  launchPreparedHandoffViaBg,
  prepareHandoffPreviewViaBg,
  downloadConversationAsMarkdownViaBg,
  downloadConversationAsJsonLocal
} from './handoff-bg-client.js';

const scriptLoadedAt = Date.now();
let firstTurnObserver = null;

function sendTraceToBg(entry) {
  try {
    chrome?.runtime?.sendMessage?.({ type: 'PHERO_TRACE_LOG', entry })?.catch?.(() => {});
  } catch {}
}

function saveTabReportToBg(report) {
  try {
    chrome?.runtime?.sendMessage?.({ type: 'PHERO_SAVE_TAB_REPORT', report })?.catch?.(() => {});
  } catch {}
}

function runBackgroundSelectorHealth(providerId) {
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
    } catch {}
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

function observeFirstTurnMount(providerId) {
  if (firstTurnObserver) {
    firstTurnObserver.disconnect();
    firstTurnObserver = null;
  }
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
    firstTurnObserver?.disconnect();
    firstTurnObserver = null;
  };
  firstTurnObserver = new MutationObs(() => {
    if (getTurnElementsForProvider(document, providerId).length > 0) {
      runBackgroundSelectorHealth(providerId);
      stop();
    }
  });
  firstTurnObserver.observe(document.body, { childList: true, subtree: true });
  setTimeout(() => {
    if (!stopped) {
      runBackgroundSelectorHealth(providerId);
      stop();
    }
  }, 15000);
}

function hasExtensionRuntimeId() {
  try {
    return typeof chrome !== 'undefined' && typeof chrome.runtime?.id === 'string' && chrome.runtime.id.length > 0;
  } catch {
    return false;
  }
}

const hadRuntimeIdAtStartup = hasExtensionRuntimeId();

function isExtensionOrphaned() {
  try {
    if (typeof chrome === 'undefined' || !chrome.runtime) return false;
    if ('id' in chrome.runtime && !chrome.runtime.id) return true;
    return hadRuntimeIdAtStartup && !hasExtensionRuntimeId();
  } catch {
    return true;
  }
}

getSettings().then(s => Logger.setEnabled(Boolean(s.debugLogging))).catch(() => {});
const handleStorageChanged = (changes, area) => {
  if (area === 'local' && changes.phero_settings?.newValue) {
    Logger.setEnabled(Boolean(changes.phero_settings.newValue.debugLogging));
  }
};
if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
  chrome.storage.onChanged.addListener(handleStorageChanged);
}

Logger.info('PHERO content script loaded on page', {
  href: window.location.href
});
const currentUrl = new URL(window.location.href);
const registry = AdapterRegistry.getInstance();
const adapter = registry.findAdapterByUrl(currentUrl);
if (adapter && adapter.startDiagnostics) {
  adapter.startDiagnostics(document);
}
if (adapter?.id) {
  setTimeout(() => observeFirstTurnMount(adapter.id), 400);
}

let activeCaptureController = null;
let activeFinishEarlyController = null;
let activeHandoffController = null;
let lastCapturedExtraction = null;
let liveCaptureState = { capturing: false, progress: null, status: null };
let lifecycleIntervalId = null;
let isOrphaned = false;
let currentUnmount = null;
let currentProviderId = null;
let lastUrl = window.location.href;
let messageListenerAttached = false;

function handleOrphanedContext() {
  if (isOrphaned) return;
  isOrphaned = true;
  if (lifecycleIntervalId) {
    clearInterval(lifecycleIntervalId);
    lifecycleIntervalId = null;
  }
  activeCaptureController?.abort();
  activeCaptureController = null;
  activeFinishEarlyController = null;
  activeHandoffController?.abort();
  activeHandoffController = null;
  try {
    resetDiagnostics();
  } catch {}
  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
      chrome.storage.onChanged.removeListener(handleStorageChanged);
    }
  } catch {}
  try {
    window.dispatchEvent(new CustomEvent('phero:orphaned'));
  } catch {}
}

function cleanupOnUnload() {
  activeCaptureController?.abort();
  activeCaptureController = null;
  activeFinishEarlyController = null;
  activeHandoffController?.abort();
  activeHandoffController = null;
  if (lifecycleIntervalId) {
    clearInterval(lifecycleIntervalId);
    lifecycleIntervalId = null;
  }
  try {
    resetDiagnostics();
  } catch {}
  if (currentUnmount) {
    try {
      currentUnmount();
    } catch {}
    currentUnmount = null;
  }
}

async function runCaptureWithProgress(currentAdapter, options = {}) {
  if (isExtensionOrphaned()) {
    handleOrphanedContext();
    throw new Error('Extension context invalidated. Reload this tab.');
  }
  if (activeCaptureController) {
    activeCaptureController.abort();
  }
  activeCaptureController = new AbortController();
  activeFinishEarlyController = new AbortController();
  const signal = activeCaptureController.signal;
  const finishEarlySignal = activeFinishEarlyController.signal;
  const settings = await getSettings().catch(() => ({}));
  liveCaptureState = { capturing: true, progress: { method: currentAdapter.id === 'chatgpt' ? 'API' : 'DOM', messagesCaptured: 0, pagesFetched: 0, elapsed: 0 }, status: 'capturing' };

  const onProgress = progress => {
    if (isExtensionOrphaned()) {
      handleOrphanedContext();
      return;
    }
    liveCaptureState = { capturing: true, progress, status: 'capturing' };
    try {
      window.dispatchEvent(new CustomEvent('phero:capture-progress', { detail: progress }));
    } catch {}
    try {
      chrome.runtime.sendMessage({
        type: 'PHERO_CAPTURE_PROGRESS',
        progress
      })?.catch?.(() => {});
    } catch (err) {
      if (/Extension context invalidated/i.test(err?.message || '')) {
        handleOrphanedContext();
      }
    }
    options.onProgress?.(progress);
  };

  try {
    const extraction = await currentAdapter.extractConversation(document, {
      ...options,
      signal,
      finishEarlySignal,
      includeThinkingAndTools: settings.includeThinkingAndTools,
      includeToolAndSystem: settings.includeToolAndSystem,
      experimentalGeminiRpc: settings.experimentalGeminiRpc,
      resumeFromCache: Boolean(options.resumeFromCache),
      onProgress
    });
    if (extraction?.conversation?.messages?.length > 0) {
      lastCapturedExtraction = extraction;
    }
    const status = extraction?.completeness || 'UNKNOWN';
    liveCaptureState = {
      capturing: false,
      progress: liveCaptureState.progress,
      status
    };
    sendTraceToBg({
      stage: 'capture',
      event: 'capture_finished',
      provider: currentAdapter.id,
      status,
      code: extraction?.reasonCode || null,
      meta: { method: extraction?.method || 'DOM', count: extraction?.conversation?.messages?.length ?? 0 }
    });
    saveTabReportToBg({
      status,
      reasonCode: extraction?.reasonCode || null,
      method: extraction?.method || 'DOM',
      messageCount: extraction?.conversation?.messages?.length ?? 0,
      pendingDecision: status !== 'COMPLETE',
      cancelled: false,
      verificationReport: extraction?.verificationReport || {
        status,
        reasonCode: extraction?.reasonCode || null,
        method: extraction?.method || 'DOM',
        totalMessages: extraction?.conversation?.messages?.length ?? 0
      }
    });
    try {
      window.dispatchEvent(new CustomEvent('phero:capture-finished', { detail: { completeness: status } }));
    } catch {}
    return extraction;
  } catch (err) {
    const cancelled = err?.name === 'AbortError';
    liveCaptureState = { capturing: false, progress: liveCaptureState.progress, status: cancelled ? 'cancelled' : 'error' };
    sendTraceToBg({
      stage: 'capture',
      event: cancelled ? 'capture_cancelled' : 'capture_error',
      provider: currentAdapter.id,
      status: cancelled ? 'CANCELLED' : 'ERROR',
      code: err?.code || null
    });
    if (cancelled) {
      saveTabReportToBg({
        status: 'CANCELLED',
        reasonCode: 'CANCELLED',
        cancelled: true,
        pendingDecision: false,
        verificationReport: {
          status: 'CANCELLED',
          reasonCode: 'CANCELLED',
          totalMessages: lastCapturedExtraction?.conversation?.messages?.length ?? 0
        }
      });
    }
    throw err;
  } finally {
    activeCaptureController = null;
    activeFinishEarlyController = null;
  }
}

async function executeHandoff(currentAdapter, destination, options = {}) {
  if (isExtensionOrphaned()) {
    handleOrphanedContext();
    throw new Error('Extension context invalidated. Reload this tab.');
  }
  Logger.info('Executing handoff from content script', {
    source: currentAdapter.id,
    destination
  });
  const extraction = options.useCached && lastCapturedExtraction
    ? lastCapturedExtraction
    : await runCaptureWithProgress(currentAdapter, options);

  if (!extraction || extraction.conversation.messages.length === 0) {
    throw new Error('No conversation messages detected on page.');
  }

  activeHandoffController?.abort();
  activeHandoffController = new AbortController();
  try {
    return await launchPreparedHandoffViaBg({
      extraction,
      sourceProvider: currentAdapter.id,
      destinationProvider: destination,
      deliveryMode: options.deliveryMode,
      partSizeBytes: options.partSizeBytes,
      largeChatStrategy: options.largeChatStrategy,
      recentMessagesCount: options.recentMessagesCount,
      excludeOldestCount: options.excludeOldestCount,
      signal: activeHandoffController.signal
    });
  } finally {
    activeHandoffController = null;
  }
}

function initialize(forceRemount = false) {
  if (isOrphaned || isExtensionOrphaned()) {
    handleOrphanedContext();
    return;
  }
  const registry = AdapterRegistry.getInstance();
  const currentUrl = new URL(window.location.href);
  const adapter = registry.findAdapterByUrl(currentUrl);
  if (!adapter) {
    if (currentProviderId) {
      Logger.info('[PHERO LIFECYCLE] Provider no longer matches. Cleaning up.', {
        url: currentUrl.hostname
      });
      if (currentUnmount) {
        currentUnmount();
        currentUnmount = null;
      }
      currentProviderId = null;
    }
    return;
  }
  const host = document.getElementById('phero-floating-host');
  const needsMount = forceRemount || !host || currentProviderId !== adapter.id;
  if (needsMount) {
    Logger.info(`[PHERO LIFECYCLE] Mounting for provider: ${adapter.name}`, {
      id: adapter.id,
      forceRemount,
      hasHost: !!host
    });
    if (currentUnmount) {
      currentUnmount();
      currentUnmount = null;
    }
    currentProviderId = adapter.id;
    currentUnmount = mountFloatingPill(adapter.id);
    InjectionCoordinator.checkAndPerformInjection(adapter.id);
    if (adapter.startDiagnostics) {
      adapter.startDiagnostics(document);
    }
  }
}

function checkSpaNavigation() {
  if (window.location.href !== lastUrl) {
    const previousUrl = lastUrl;
    const nextUrl = window.location.href;
    Logger.info('[PHERO LIFECYCLE] SPA navigation detected', {
      from: previousUrl,
      to: nextUrl
    });
    lastUrl = nextUrl;
    lastCapturedExtraction = null;
    if (activeCaptureController) {
      const prevCgId = extractChatGPTConversationId(previousUrl);
      const nextCgId = extractChatGPTConversationId(nextUrl);
      if (prevCgId !== nextCgId || currentProviderId !== 'chatgpt') {
        activeCaptureController.abort();
      }
    }
    activeHandoffController?.abort();
    return true;
  }
  return false;
}

function attachMessageListener() {
  if (messageListenerAttached) return;
  messageListenerAttached = true;
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (isOrphaned || isExtensionOrphaned()) {
      handleOrphanedContext();
      sendResponse({ success: false, orphaned: true, error: 'Extension context invalidated. Reload this tab.' });
      return false;
    }
    const registry = AdapterRegistry.getInstance();
    const adapter = registry.findAdapterByUrl(new URL(window.location.href));
    if (!adapter) {
      if (message.type === 'PHERO_CHECK_STATE' || message.type === 'PHERO_TRIGGER_HANDOFF') {
        sendResponse({
          error: 'No active provider'
        });
      }
      return false;
    }
    if (message.type === 'PHERO_CHECK_STATE') {
      (async () => {
        try {
          const state = await adapter.detectState(document);
          sendResponse({
            type: 'PHERO_STATE_RESPONSE',
            providerId: adapter.id,
            state
          });
        } catch {
          sendResponse({
            type: 'PHERO_STATE_RESPONSE',
            providerId: adapter.id,
            state: {
              isAvailable: false,
              isInConversation: false
            }
          });
        }
      })();
      return true;
    }
    if (message.type === 'PHERO_CHECK_SELECTOR_HEALTH') {
      try {
        const health = runBackgroundSelectorHealth(adapter.id) || checkSelectorHealth(document, adapter.id, { settledMs: Date.now() - scriptLoadedAt });
        sendResponse({ success: true, health });
      } catch (err) {
        sendResponse({
          success: false,
          error: err instanceof Error ? err.message : 'Selector health check failed'
        });
      }
      return false;
    }
    if (message.type === 'PHERO_RECORD_SAMPLE') {
      if (process.env.NODE_ENV === 'production') {
        sendResponse({ success: false, error: 'Only available in development mode.' });
        return false;
      }
      (async () => {
        try {
          const turns = getTurnElementsForProvider(document, adapter.id);
          const sample = {
            providerId: adapter.id,
            recordedAt: new Date().toISOString(),
            apiSample: getLastSanitizedApiSample(),
            domSample: sanitizeDomTurnMarkup(document, adapter.id, turns)
          };
          await chrome.storage?.local?.set?.({ phero_dev_recorded_sample: sample });
          sendResponse({ success: true, sample });
        } catch (err) {
          sendResponse({
            success: false,
            error: err instanceof Error ? err.message : 'Failed to record sample'
          });
        }
      })();
      return true;
    }
    if (message.type === 'PHERO_GET_CAPTURE_STATUS') {
      sendResponse({
        success: true,
        ...liveCaptureState,
        lastVerificationReport: lastCapturedExtraction?.verificationReport || null
      });
      return false;
    }
    if (message.type === 'PHERO_FINISH_CAPTURE_EARLY') {
      if (activeFinishEarlyController) {
        activeFinishEarlyController.abort();
        sendResponse({ success: true, finishingEarly: true });
      } else {
        sendResponse({ success: false });
      }
      return false;
    }
    if (message.type === 'PHERO_CANCEL_CAPTURE') {
      if (activeCaptureController || activeHandoffController) {
        activeCaptureController?.abort();
        activeHandoffController?.abort();
        sendResponse({ success: true, cancelled: true });
      } else {
        sendResponse({ success: false });
      }
      return false;
    }
    if (message.type === 'PHERO_CAPTURE_CONVERSATION') {
      (async () => {
        try {
          const extraction = await runCaptureWithProgress(adapter, {
            resumeFromCache: Boolean(message.resumeFromCache)
          });
          if (!extraction || extraction.conversation.messages.length === 0) {
            sendResponse({ success: false, error: 'No conversation messages detected on page.' });
            return;
          }
          const settings = await getSettings().catch(() => ({}));
          const preview = await prepareHandoffPreviewViaBg(extraction, message.destinationProvider || 'claude', {
            deliveryMode: message.deliveryMode || settings.defaultDeliveryMode || 'auto',
            partSizeBytes: settings.partSizeBytes,
            largeChatThresholdBytes: settings.largeChatThresholdBytes,
            largeChatMaxParts: settings.largeChatMaxParts,
            largeChatRecentCount: settings.largeChatRecentCount
          });
          const msgs = extraction.conversation.messages || [];
          const timestamps = msgs.map(m => m?.timestamp).filter(t => typeof t === 'number' && Number.isFinite(t) && t > 0);
          const dateRange = timestamps.length > 0
            ? { start: Math.min(...timestamps), end: Math.max(...timestamps) }
            : null;
          sendResponse({
            success: true,
            summary: {
              title: extraction.conversation.title,
              completeness: extraction.completeness || (extraction.isComplete ? 'COMPLETE' : 'PARTIAL'),
              reasonCode: extraction.reasonCode || null,
              isComplete: extraction.isComplete,
              method: extraction.method || 'DOM',
              warnings: extraction.warnings || (extraction.warning ? [extraction.warning] : []),
              warning: extraction.warning,
              stats: extraction.stats || {
                messages: msgs.length,
                codeBlocks: 0,
                images: 0,
                files: 0,
                branches: 0
              },
              roleCounts: extraction.roleCounts || extraction.stats?.roleCounts || null,
              branch: extraction.branch || 'active',
              alternateVersionsCount: extraction.alternateVersionsCount ?? 0,
              verification: extraction.verification || null,
              verificationReport: extraction.verificationReport || null,
              methodRanges: extraction.methodRanges || null,
              endpointVariant: extraction.endpointVariant || null,
              pageCount: extraction.pageCount ?? null,
              pageSizes: extraction.pageSizes || null,
              elapsedMs: extraction.elapsedMs ?? null,
              dateRange,
              ...(extraction.branchInfo ? { branchInfo: extraction.branchInfo } : {}),
              totalBytes: preview.totalBytes,
              partCount: preview.partCount,
              deliveryMode: preview.deliveryMode,
              canInlineText: preview.canInlineText,
              isVeryLarge: preview.isVeryLarge,
              recentMessagesCount: preview.recentMessagesCount
            }
          });
        } catch (err) {
          sendResponse({
            success: false,
            cancelled: err?.name === 'AbortError',
            conversationChanged: Boolean(err?.conversationChanged || err?.code === 'CONVERSATION_CHANGED'),
            error: err instanceof Error ? err.message : 'Failed to capture conversation'
          });
        }
      })();
      return true;
    }
    if (message.type === 'PHERO_TRIGGER_HANDOFF') {
      (async () => {
        try {
          const res = await executeHandoff(adapter, message.destinationProvider, {
            useCached: Boolean(message.useCached),
            deliveryMode: message.deliveryMode,
            largeChatStrategy: message.largeChatStrategy,
            recentMessagesCount: message.recentMessagesCount,
            excludeOldestCount: message.excludeOldestCount
          });
          sendResponse({
            success: true,
            result: res,
            isComplete: res?.isComplete ?? true,
            completeness: res?.completeness,
            warning: res?.warning,
            warnings: res?.warnings
          });
        } catch (err) {
          sendResponse({
            success: false,
            quotaExceeded: Boolean(err?.quotaExceeded),
            error: err instanceof Error ? err.message : 'Failed to extract conversation'
          });
        }
      })();
      return true;
    }
    if (message.type === 'PHERO_EXPORT_MD') {
      (async () => {
        try {
          const extraction = (message.useCached && lastCapturedExtraction)
            ? lastCapturedExtraction
            : await runCaptureWithProgress(adapter);
          const settings = await getSettings().catch(() => ({}));
          const filenames = await downloadConversationAsMarkdownViaBg(document, extraction, settings.partSizeBytes);
          sendResponse({ success: true, filenames });
        } catch (err) {
          Logger.error('Markdown export failed', err);
          sendResponse({ success: false, error: err instanceof Error ? err.message : 'Markdown export failed' });
        }
      })();
      return true;
    }
    if (message.type === 'PHERO_EXPORT') {
      (async () => {
        try {
          const extraction = (message.useCached && lastCapturedExtraction)
            ? lastCapturedExtraction
            : await runCaptureWithProgress(adapter);
          const filename = downloadConversationAsJsonLocal(document, extraction);
          sendResponse({ success: true, filename });
        } catch (err) {
          Logger.error('Export failed', err);
          sendResponse({ success: false, error: err instanceof Error ? err.message : 'Export failed' });
        }
      })();
      return true;
    }
    return false;
  });
}

function startLifecycleManager() {
  Logger.info('[PHERO LIFECYCLE] Starting resilient lifecycle manager');
  attachMessageListener();
  initialize();

  const onNavOrVisibility = () => {
    if (isExtensionOrphaned()) {
      handleOrphanedContext();
      return;
    }
    if (checkSpaNavigation()) {
      initialize();
    }
  };
  window.addEventListener('popstate', onNavOrVisibility);
  window.addEventListener('hashchange', onNavOrVisibility);
  window.addEventListener('pagehide', cleanupOnUnload);
  window.addEventListener('beforeunload', cleanupOnUnload);
  window.addEventListener('phero:cancel-capture', () => {
    activeCaptureController?.abort();
    activeHandoffController?.abort();
  });
  window.addEventListener('phero:finish-capture-early', () => {
    activeFinishEarlyController?.abort();
  });

  lifecycleIntervalId = setInterval(() => {
    try {
      if (isExtensionOrphaned()) {
        handleOrphanedContext();
        return;
      }
      let shouldCheck = checkSpaNavigation();
      if (currentProviderId) {
        const host = document.getElementById('phero-floating-host');
        if (!host) {
          Logger.info('[PHERO LIFECYCLE] Host element removed from DOM. Hydration or body replacement suspected.');
          shouldCheck = true;
        } else if (!document.body.contains(host)) {
          Logger.info('[PHERO LIFECYCLE] Host element disconnected from body.');
          shouldCheck = true;
        }
      }
      if (shouldCheck) {
        initialize();
      }
    } catch (err) {
      Logger.error('[PHERO LIFECYCLE] Exception in lifecycle loop', err);
    }
  }, 1000);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', startLifecycleManager);
} else {
  startLifecycleManager();
}
