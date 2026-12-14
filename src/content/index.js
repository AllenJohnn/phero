import { AdapterRegistry } from '../adapters/registry.js';
import { mountFloatingPill } from '../ui/floating-action/mount.js';
import { InjectionCoordinator } from './injection-coordinator.js';
import { Logger } from '../shared/logger.js';
import { getSettings } from '../core/storage/settings.js';
import { checkSelectorHealth, getTurnElementsForProvider } from '../shared/selector-health.js';
import {
  getLastSanitizedApiSample,
  sanitizeDomTurnMarkup
} from '../shared/sample-sanitizer.js';
import {
  launchPreparedHandoff,
  prepareHandoffPreview,
  downloadConversationAsMarkdown,
  downloadConversationAsJson
} from './handoff-launcher.js';

getSettings().then(s => Logger.setEnabled(Boolean(s.debugLogging))).catch(() => {});
if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.phero_settings?.newValue) {
      Logger.setEnabled(Boolean(changes.phero_settings.newValue.debugLogging));
    }
  });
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

let activeCaptureController = null;
let lastCapturedExtraction = null;

async function runCaptureWithProgress(currentAdapter, options = {}) {
  if (activeCaptureController) {
    activeCaptureController.abort();
  }
  activeCaptureController = new AbortController();
  const signal = activeCaptureController.signal;
  const settings = await getSettings().catch(() => ({}));

  const onProgress = progress => {
    try {
      chrome.runtime.sendMessage({
        type: 'PHERO_CAPTURE_PROGRESS',
        progress
      })?.catch?.(() => {});
    } catch {}
    options.onProgress?.(progress);
  };

  try {
    const extraction = await currentAdapter.extractConversation(document, {
      ...options,
      signal,
      includeThinkingAndTools: settings.includeThinkingAndTools,
      experimentalGeminiRpc: settings.experimentalGeminiRpc,
      onProgress
    });
    if (extraction?.conversation?.messages?.length > 0) {
      lastCapturedExtraction = extraction;
    }
    return extraction;
  } finally {
    activeCaptureController = null;
  }
}

async function executeHandoff(currentAdapter, destination, options = {}) {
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

  return launchPreparedHandoff({
    extraction,
    sourceProvider: currentAdapter.id,
    destinationProvider: destination,
    deliveryMode: options.deliveryMode,
    partSizeBytes: options.partSizeBytes,
    largeChatStrategy: options.largeChatStrategy,
    recentMessagesCount: options.recentMessagesCount,
    signal: options.signal
  });
}
let currentUnmount = null;
let currentProviderId = null;
let lastUrl = window.location.href;
function initialize(forceRemount = false) {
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
let messageListenerAttached = false;
function attachMessageListener() {
  if (messageListenerAttached) return;
  messageListenerAttached = true;
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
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
        } catch (err) {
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
        const health = checkSelectorHealth(document, adapter.id);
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
        sendResponse({ success: false, error: 'Record sample is only available in development mode.' });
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
    if (message.type === 'PHERO_CANCEL_CAPTURE') {
      if (activeCaptureController) {
        activeCaptureController.abort();
        sendResponse({ success: true, cancelled: true });
      } else {
        sendResponse({ success: false });
      }
      return false;
    }
    if (message.type === 'PHERO_CAPTURE_CONVERSATION') {
      (async () => {
        try {
          const extraction = await runCaptureWithProgress(adapter);
          if (!extraction || extraction.conversation.messages.length === 0) {
            sendResponse({ success: false, error: 'No conversation messages detected on page.' });
            return;
          }
          const settings = await getSettings().catch(() => ({}));
          const preview = prepareHandoffPreview(extraction, message.destinationProvider || 'claude', {
            deliveryMode: message.deliveryMode || settings.defaultDeliveryMode || 'auto',
            partSizeBytes: settings.partSizeBytes,
            largeChatThresholdBytes: settings.largeChatThresholdBytes,
            largeChatMaxParts: settings.largeChatMaxParts,
            largeChatRecentCount: settings.largeChatRecentCount
          });
          sendResponse({
            success: true,
            summary: {
              title: extraction.conversation.title,
              completeness: extraction.completeness || (extraction.isComplete ? 'COMPLETE' : 'PARTIAL'),
              isComplete: extraction.isComplete,
              method: extraction.method || 'DOM',
              warnings: extraction.warnings || (extraction.warning ? [extraction.warning] : []),
              warning: extraction.warning,
              stats: extraction.stats || {
                messages: extraction.conversation.messages.length,
                codeBlocks: 0,
                images: 0,
                files: 0,
                branches: 0
              },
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
            recentMessagesCount: message.recentMessagesCount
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
          const filenames = downloadConversationAsMarkdown(document, extraction, settings.partSizeBytes);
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
          const filename = downloadConversationAsJson(document, extraction);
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
  setInterval(() => {
    try {
      let shouldCheck = false;
      if (window.location.href !== lastUrl) {
        Logger.info('[PHERO LIFECYCLE] SPA navigation detected', {
          from: lastUrl,
          to: window.location.href
        });
        lastUrl = window.location.href;
        shouldCheck = true;
      }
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