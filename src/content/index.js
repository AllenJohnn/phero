import { findContentAdapterMetaByUrl, loadContentAdapter } from './content-adapters.js';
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
const initialAdapterMeta = findContentAdapterMetaByUrl(currentUrl);
let firstTurnStartTimer = null;
if (initialAdapterMeta?.id) {
  firstTurnStartTimer = setTimeout(() => {
    firstTurnStartTimer = null;
    observeFirstTurnMount(initialAdapterMeta.id);
  }, 400);
}

let activeCaptureController = null;
let activeFinishEarlyController = null;
let activeHandoffController = null;
let activeDeepVerifyController = null;
let lastCapturedExtraction = null;
let liveCaptureState = { capturing: false, progress: null, status: null };
let liveReportSnapshot = null;
const MAX_CAPTURE_WATCHDOG_MS = 180000;
let lifecycleIntervalId = null;
let isOrphaned = false;
let currentUnmount = null;
let currentProviderId = null;
let lastUrl = window.location.href;
let messageListenerAttached = false;
let lifecycleListenersAttached = false;
let onNavOrVisibilityRef = null;
let onCancelCaptureEvent = null;
let onFinishEarlyEvent = null;
let onUnhandledRejectionEvent = null;

function detachLifecycleListeners() {
  if (firstTurnStartTimer) {
    clearTimeout(firstTurnStartTimer);
    firstTurnStartTimer = null;
  }
  if (lifecycleIntervalId) {
    clearInterval(lifecycleIntervalId);
    lifecycleIntervalId = null;
  }
  if (lifecycleListenersAttached) {
    if (onNavOrVisibilityRef) {
      window.removeEventListener('popstate', onNavOrVisibilityRef);
      window.removeEventListener('hashchange', onNavOrVisibilityRef);
    }
    window.removeEventListener('pagehide', cleanupOnUnload);
    window.removeEventListener('beforeunload', cleanupOnUnload);
    if (onCancelCaptureEvent) window.removeEventListener('phero:cancel-capture', onCancelCaptureEvent);
    if (onFinishEarlyEvent) window.removeEventListener('phero:finish-capture-early', onFinishEarlyEvent);
    if (onUnhandledRejectionEvent) window.removeEventListener('unhandledrejection', onUnhandledRejectionEvent);
    lifecycleListenersAttached = false;
  }
}

function handleOrphanedContext() {
  if (isOrphaned) return;
  isOrphaned = true;
  detachLifecycleListeners();
  activeCaptureController?.abort();
  activeCaptureController = null;
  activeFinishEarlyController = null;
  activeHandoffController?.abort();
  activeHandoffController = null;
  activeDeepVerifyController?.abort();
  activeDeepVerifyController = null;
  try { stopFirstTurnObserver(); } catch { /* ignore */ }
  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
      chrome.storage.onChanged.removeListener(handleStorageChanged);
    }
  } catch { /* ignore */ }
  try { window.dispatchEvent(new CustomEvent('phero:orphaned')); } catch { /* ignore */ }
}

function cleanupOnUnload() {
  detachLifecycleListeners();
  activeCaptureController?.abort();
  activeCaptureController = null;
  activeFinishEarlyController = null;
  activeHandoffController?.abort();
  activeHandoffController = null;
  activeDeepVerifyController?.abort();
  activeDeepVerifyController = null;
  try { stopFirstTurnObserver(); } catch { /* ignore */ }
  if (currentUnmount) {
    try { currentUnmount(); } catch { /* ignore */ }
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
  const captureStartTime = Date.now();
  const settings = await getSettings().catch(() => ({}));
  liveReportSnapshot = {
    stage: 'starting',
    status: 'capturing',
    elapsedMs: 0,
    pageCount: 0,
    pageLog: [],
    trace: [],
    v2PayloadKeys: null,
    provider: currentAdapter.id
  };
  let watchdogTriggered = false;
  const maxCaptureMs = typeof options.maxCaptureMs === 'number' && options.maxCaptureMs > 0
    ? options.maxCaptureMs
    : MAX_CAPTURE_WATCHDOG_MS;
  const watchdogTimer = setTimeout(() => {
    watchdogTriggered = true;
    liveReportSnapshot = {
      ...(liveReportSnapshot || {}),
      status: 'PARTIAL',
      reasonCode: `STAGE_TIMEOUT:${liveReportSnapshot?.stage || 'capture'}`,
      elapsedMs: Date.now() - captureStartTime
    };
    activeFinishEarlyController?.abort();
    activeCaptureController?.abort();
  }, maxCaptureMs);
  liveCaptureState = {
    capturing: true,
    progress: { method: currentAdapter.id === 'chatgpt' ? 'API' : 'DOM', messagesCaptured: 0, pagesFetched: 0, elapsed: 0 },
    status: 'capturing'
  };

  const onLiveReport = snapshot => {
    liveReportSnapshot = {
      ...(liveReportSnapshot || {}),
      ...snapshot,
      provider: currentAdapter.id,
      elapsedMs: snapshot?.elapsedMs ?? (Date.now() - captureStartTime),
      trace: Array.isArray(snapshot?.trace) ? snapshot.trace.slice(-50) : (liveReportSnapshot?.trace || [])
    };
  };

  const onProgress = progress => {
    if (isExtensionOrphaned()) {
      handleOrphanedContext();
      return;
    }
    liveCaptureState = { capturing: true, progress, status: 'capturing' };
    liveReportSnapshot = {
      ...(liveReportSnapshot || {}),
      stage: progress?.stage || liveReportSnapshot?.stage || 'capturing',
      elapsedMs: progress?.elapsed ?? (Date.now() - captureStartTime),
      messagesCaptured: progress?.messagesCaptured ?? liveReportSnapshot?.messagesCaptured ?? 0,
      pagesFetched: progress?.pagesFetched ?? liveReportSnapshot?.pagesFetched ?? 0
    };
    try { window.dispatchEvent(new CustomEvent('phero:capture-progress', { detail: progress })); } catch { /* ignore */ }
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
      strictVerification: options.forceCrossCheck ? true : settings.strictVerification !== false,
      forceCrossCheck: Boolean(options.forceCrossCheck),
      experimentalGeminiRpc: settings.experimentalGeminiRpc,
      resumeFromCache: Boolean(options.resumeFromCache),
      onLiveReport,
      onProgress
    });
    if (extraction?.conversation?.messages?.length > 0) {
      lastCapturedExtraction = extraction;
    }
    const status = extraction?.completeness || 'UNKNOWN';
    liveCaptureState = { capturing: false, progress: liveCaptureState.progress, status };
    if (extraction?.verificationReport) {
      liveReportSnapshot = {
        ...extraction.verificationReport,
        stage: 'complete',
        elapsedMs: extraction.elapsedMs ?? (Date.now() - captureStartTime),
        pageLog: extraction.pageLog || extraction.verificationReport.pageLog || liveReportSnapshot?.pageLog || [],
        v2PayloadKeys: extraction.v2PayloadKeys || extraction.verificationReport.v2PayloadKeys || liveReportSnapshot?.v2PayloadKeys || null,
        trace: (extraction.verificationReport.trace || liveReportSnapshot?.trace || []).slice(-50)
      };
    }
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
      messageCount: extraction?.roleCounts?.shownTurns ?? extraction?.conversation?.messages?.length ?? 0,
      pendingDecision: status !== 'COMPLETE',
      cancelled: false,
      verificationReport: extraction?.verificationReport || liveReportSnapshot || {
        status,
        reasonCode: extraction?.reasonCode || null,
        method: extraction?.method || 'DOM',
        stage: 'complete',
        elapsedMs: Date.now() - captureStartTime,
        totalMessages: extraction?.conversation?.messages?.length ?? 0
      }
    });
    try { window.dispatchEvent(new CustomEvent('phero:capture-finished', { detail: { completeness: status } })); } catch { /* ignore */ }
    return extraction;
  } catch (err) {
    const cancelled = !watchdogTriggered && err?.name === 'AbortError';
    const timeoutReason = watchdogTriggered ? `STAGE_TIMEOUT:${liveReportSnapshot?.stage || 'capture'}` : null;
    liveCaptureState = { capturing: false, progress: liveCaptureState.progress, status: cancelled ? 'cancelled' : (watchdogTriggered ? 'timeout' : 'error') };
    liveReportSnapshot = {
      ...(liveReportSnapshot || {}),
      status: cancelled ? 'CANCELLED' : (watchdogTriggered ? 'PARTIAL' : 'ERROR'),
      reasonCode: cancelled ? 'CANCELLED' : (timeoutReason || err?.code || 'ERROR'),
      elapsedMs: Date.now() - captureStartTime,
      trace: (liveReportSnapshot?.trace || []).slice(-50)
    };
    sendTraceToBg({
      stage: 'capture',
      event: cancelled ? 'capture_cancelled' : (watchdogTriggered ? 'capture_timeout' : 'capture_error'),
      provider: currentAdapter.id,
      status: cancelled ? 'CANCELLED' : (watchdogTriggered ? 'PARTIAL' : 'ERROR'),
      code: timeoutReason || err?.code || null
    });
    saveTabReportToBg({
      status: liveReportSnapshot.status,
      reasonCode: liveReportSnapshot.reasonCode,
      cancelled,
      pendingDecision: false,
      verificationReport: liveReportSnapshot
    });
    if (watchdogTriggered) {
      const timeoutErr = new Error(`Capture timed out (${timeoutReason}).`);
      timeoutErr.code = timeoutReason;
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimeout(watchdogTimer);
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

  if (activeHandoffController) {
    return { success: false, error: 'A handoff is already in progress.' };
  }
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
  const adapterMeta = findContentAdapterMetaByUrl(new URL(window.location.href));
  if (!adapterMeta) {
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
  if (forceRemount || !host || currentProviderId !== adapterMeta.id) {
    if (currentUnmount) {
      currentUnmount();
      currentUnmount = null;
    }
    currentProviderId = adapterMeta.id;
    currentUnmount = mountFloatingPill(adapterMeta.id, {
      onStartHandoff: async dest => {
        const adapter = await loadContentAdapter(adapterMeta.id);
        return executeHandoff(adapter, dest);
      }
    });
    InjectionCoordinator.checkAndPerformInjection(adapterMeta.id);
    if (process.env.NODE_ENV !== 'production') {
      loadContentAdapter(adapterMeta.id).then(a => a?.startDiagnostics?.(document)).catch(() => {});
    }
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
    getLiveReportSnapshot: () => liveReportSnapshot || lastCapturedExtraction?.verificationReport || {
      stage: liveCaptureState.capturing ? 'capturing' : 'idle',
      status: liveCaptureState.status || 'IDLE',
      elapsedMs: liveCaptureState.progress?.elapsed ?? 0,
      pageLog: [],
      trace: [],
      v2PayloadKeys: null
    },
    getLastCapturedExtraction: () => lastCapturedExtraction,
    runCaptureWithProgress,
    runDeepVerify: async () => {
      const ext = lastCapturedExtraction;
      const conversationId = ext?.conversation?.id || extractChatGPTConversationId(window.location.href);
      if (!ext || !conversationId) {
        return { status: 'unavailable', reason: 'NO_CAPTURE', label: 'Deep: not available' };
      }
      activeDeepVerifyController?.abort();
      activeDeepVerifyController = new AbortController();
      const adapter = await loadContentAdapter(currentProviderId || 'chatgpt');
      if (typeof adapter?.deepVerify !== 'function') {
        activeDeepVerifyController = null;
        return { status: 'unavailable', reason: 'UNSUPPORTED_PROVIDER', label: 'Deep: not available' };
      }
      try {
        const res = await adapter.deepVerify({
          origin: window.location.origin,
          conversationId,
          rawMessages: ext._rawMessagesForDeepVerify || ext.conversation?.messages || [],
          currentNode: ext._currentNodeForDeepVerify || ext.conversation?.messages?.at(-1)?.id || null,
          signal: activeDeepVerifyController.signal
        });
        if (ext.verificationReport) {
          ext.verificationReport = {
            ...ext.verificationReport,
            deepVerify: res
          };
          liveReportSnapshot = ext.verificationReport;
          saveTabReportToBg({
            status: ext.completeness || 'COMPLETE',
            reasonCode: ext.reasonCode || null,
            method: ext.method || 'API',
            messageCount: ext.roleCounts?.shownTurns ?? ext.conversation?.messages?.length ?? 0,
            pendingDecision: false,
            cancelled: false,
            verificationReport: ext.verificationReport
          });
        }
        return res;
      } finally {
        activeDeepVerifyController = null;
      }
    },
    cancelDeepVerify: () => {
      if (activeDeepVerifyController) {
        activeDeepVerifyController.abort();
        activeDeepVerifyController = null;
        return { success: true, cancelled: true };
      }
      return { success: false };
    },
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

  onNavOrVisibilityRef = () => {
    if (isExtensionOrphaned()) {
      handleOrphanedContext();
      return;
    }
    if (checkSpaNavigation()) initialize();
  };
  onCancelCaptureEvent = () => {
    activeCaptureController?.abort();
    activeHandoffController?.abort();
  };
  onFinishEarlyEvent = () => {
    activeFinishEarlyController?.abort();
  };
  onUnhandledRejectionEvent = event => {
    const msg = event?.reason instanceof Error ? event.reason.message : String(event?.reason || '');
    if (/Extension context invalidated/i.test(msg)) {
      handleOrphanedContext();
    } else if (/phero/i.test(msg) || event?.reason?.code) {
      Logger.error('Unhandled rejection in content script', event?.reason);
    }
  };
  if (!lifecycleListenersAttached) {
    window.addEventListener('popstate', onNavOrVisibilityRef);
    window.addEventListener('hashchange', onNavOrVisibilityRef);
    window.addEventListener('pagehide', cleanupOnUnload);
    window.addEventListener('beforeunload', cleanupOnUnload);
    window.addEventListener('phero:cancel-capture', onCancelCaptureEvent);
    window.addEventListener('phero:finish-capture-early', onFinishEarlyEvent);
    window.addEventListener('unhandledrejection', onUnhandledRejectionEvent);
    lifecycleListenersAttached = true;
  }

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
