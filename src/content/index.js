import { AdapterRegistry } from '../adapters/registry.js';
import { resetDiagnostics } from '../adapters/chatgpt/diagnostics.js';
import { extractChatGPTConversationId } from '../adapters/chatgpt/api-constants.js';
import { mountFloatingPill } from '../ui/floating-action/mount.js';
import { InjectionCoordinator } from './injection-coordinator.js';
import { Logger } from '../shared/logger.js';
import { getSettings } from '../core/storage/settings.js';
import { launchPreparedHandoffViaBg } from './handoff-bg-client.js';
import { sendTraceToBg, saveTabReportToBg, observeFirstTurnMount, stopFirstTurnObserver } from './diagnostics-bridge.js';
import { createContentMessageHandler } from './message-router.js';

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

Logger.info('PHERO content script loaded on page', { href: window.location.href });
const currentUrl = new URL(window.location.href);
const initialAdapter = AdapterRegistry.getInstance().findAdapterByUrl(currentUrl);
if (initialAdapter?.startDiagnostics) {
  initialAdapter.startDiagnostics(document);
}
if (initialAdapter?.id) {
  setTimeout(() => observeFirstTurnMount(initialAdapter.id), 400);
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
  try { stopFirstTurnObserver(); } catch {}
  try { resetDiagnostics(); } catch {}
  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
      chrome.storage.onChanged.removeListener(handleStorageChanged);
    }
  } catch {}
  try { window.dispatchEvent(new CustomEvent('phero:orphaned')); } catch {}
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
  try { stopFirstTurnObserver(); } catch {}
  try { resetDiagnostics(); } catch {}
  if (currentUnmount) {
    try { currentUnmount(); } catch {}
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
  liveCaptureState = {
    capturing: true,
    progress: { method: currentAdapter.id === 'chatgpt' ? 'API' : 'DOM', messagesCaptured: 0, pagesFetched: 0, elapsed: 0 },
    status: 'capturing'
  };

  const onProgress = progress => {
    if (isExtensionOrphaned()) {
      handleOrphanedContext();
      return;
    }
    liveCaptureState = { capturing: true, progress, status: 'capturing' };
    try { window.dispatchEvent(new CustomEvent('phero:capture-progress', { detail: progress })); } catch {}
    try { chrome.runtime.sendMessage({ type: 'PHERO_CAPTURE_PROGRESS', progress })?.catch?.(() => {}); } catch (err) {
      if (/Extension context invalidated/i.test(err?.message || '')) handleOrphanedContext();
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
      strictVerification: settings.strictVerification !== false,
      experimentalGeminiRpc: settings.experimentalGeminiRpc,
      resumeFromCache: Boolean(options.resumeFromCache),
      onProgress
    });
    if (extraction?.conversation?.messages?.length > 0) {
      lastCapturedExtraction = extraction;
    }
    const status = extraction?.completeness || 'UNKNOWN';
    liveCaptureState = { capturing: false, progress: liveCaptureState.progress, status };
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
    try { window.dispatchEvent(new CustomEvent('phero:capture-finished', { detail: { completeness: status } })); } catch {}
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
  Logger.info('Executing handoff from content script', { source: currentAdapter.id, destination });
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
  const adapter = AdapterRegistry.getInstance().findAdapterByUrl(new URL(window.location.href));
  if (!adapter) {
    if (currentProviderId) {
      if (currentUnmount) {
        currentUnmount();
        currentUnmount = null;
      }
      currentProviderId = null;
    }
    return;
  }
  const host = document.getElementById('phero-floating-host');
  if (forceRemount || !host || currentProviderId !== adapter.id) {
    if (currentUnmount) {
      currentUnmount();
      currentUnmount = null;
    }
    currentProviderId = adapter.id;
    currentUnmount = mountFloatingPill(adapter.id);
    InjectionCoordinator.checkAndPerformInjection(adapter.id);
    if (adapter.startDiagnostics) adapter.startDiagnostics(document);
  }
}

function checkSpaNavigation() {
  if (window.location.href !== lastUrl) {
    const previousUrl = lastUrl;
    const nextUrl = window.location.href;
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
  chrome.runtime.onMessage.addListener(createContentMessageHandler({
    isOrphanedContext: () => isOrphaned || isExtensionOrphaned(),
    handleOrphanedContext,
    getLiveCaptureState: () => liveCaptureState,
    getLastCapturedExtraction: () => lastCapturedExtraction,
    runCaptureWithProgress,
    executeHandoff,
    cancelActiveOperations: () => {
      if (activeCaptureController || activeHandoffController) {
        activeCaptureController?.abort();
        activeHandoffController?.abort();
        return { success: true, cancelled: true };
      }
      return { success: false };
    },
    finishActiveCaptureEarly: () => {
      if (activeFinishEarlyController) {
        activeFinishEarlyController.abort();
        return { success: true, finishingEarly: true };
      }
      return { success: false };
    }
  }));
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
    if (checkSpaNavigation()) initialize();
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
        if (!host || !document.body.contains(host)) shouldCheck = true;
      }
      if (shouldCheck) initialize();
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
