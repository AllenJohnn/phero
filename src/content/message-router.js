import { findContentAdapterMetaByUrl, loadContentAdapter } from './content-adapters.js';
import { Logger } from '../shared/logger.js';
import { getSettings } from '../core/storage/settings.js';
import { checkSelectorHealth, getTurnElementsForProvider } from '../shared/selector-health.js';
import { getLastSanitizedApiSample, sanitizeDomTurnMarkup } from '../shared/sample-sanitizer.js';
import {
  prepareHandoffPreviewViaBg,
  downloadConversationAsMarkdownViaBg,
  downloadConversationAsJsonLocal
} from './handoff-bg-client.js';
import { normalizeTimestampToMs } from '../shared/date-utils.js';
import { runBackgroundSelectorHealth, scriptLoadedAt } from './diagnostics-bridge.js';

export function createContentMessageHandler({
  isOrphanedContext,
  handleOrphanedContext,
  getLiveCaptureState,
  getLiveReportSnapshot,
  getLastCapturedExtraction,
  runCaptureWithProgress,
  runDeepVerify,
  cancelDeepVerify,
  executeHandoff,
  cancelActiveOperations,
  finishActiveCaptureEarly
}) {
  return (message, _sender, sendResponse) => {
    if (isOrphanedContext()) {
      handleOrphanedContext();
      sendResponse({ success: false, orphaned: true, error: 'Extension context invalidated. Reload this tab.' });
      return false;
    }
    const adapterMeta = findContentAdapterMetaByUrl(new URL(window.location.href));
    if (!adapterMeta) {
      if (message.type === 'PHERO_CHECK_STATE' || message.type === 'PHERO_TRIGGER_HANDOFF') {
        sendResponse({ error: 'No active provider' });
      }
      return false;
    }
    if (message.type === 'PHERO_CHECK_STATE') {
      (async () => {
        try {
          const adapter = await loadContentAdapter(adapterMeta.id);
          const state = await adapter.detectState(document);
          sendResponse({ type: 'PHERO_STATE_RESPONSE', providerId: adapterMeta.id, state });
        } catch {
          sendResponse({
            type: 'PHERO_STATE_RESPONSE',
            providerId: adapterMeta.id,
            state: { isAvailable: false, isInConversation: false }
          });
        }
      })();
      return true;
    }
    if (message.type === 'PHERO_CHECK_SELECTOR_HEALTH') {
      try {
        const health = runBackgroundSelectorHealth(adapterMeta.id) || checkSelectorHealth(document, adapterMeta.id, { settledMs: Date.now() - scriptLoadedAt });
        sendResponse({ success: true, health });
      } catch (err) {
        sendResponse({ success: false, error: err instanceof Error ? err.message : 'Selector health check failed' });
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
          const turns = getTurnElementsForProvider(document, adapterMeta.id);
          const sample = {
            providerId: adapterMeta.id,
            recordedAt: new Date().toISOString(),
            apiSample: getLastSanitizedApiSample(),
            domSample: sanitizeDomTurnMarkup(document, adapterMeta.id, turns)
          };
          await chrome.storage?.local?.set?.({ phero_dev_recorded_sample: sample });
          sendResponse({ success: true, sample });
        } catch (err) {
          sendResponse({ success: false, error: err instanceof Error ? err.message : 'Failed to record sample' });
        }
      })();
      return true;
    }
    if (message.type === 'PHERO_GET_CAPTURE_STATUS') {
      sendResponse({
        success: true,
        ...getLiveCaptureState(),
        liveReport: typeof getLiveReportSnapshot === 'function' ? getLiveReportSnapshot() : null,
        lastVerificationReport: getLastCapturedExtraction()?.verificationReport || (typeof getLiveReportSnapshot === 'function' ? getLiveReportSnapshot() : null)
      });
      return false;
    }
    if (message.type === 'PHERO_DEEP_VERIFY') {
      (async () => {
        try {
          if (typeof runDeepVerify !== 'function') {
            sendResponse({ success: false, result: { status: 'unavailable', label: 'Deep: not available' } });
            return;
          }
          const result = await runDeepVerify();
          sendResponse({ success: true, result });
        } catch (err) {
          sendResponse({
            success: false,
            result: { status: 'unavailable', reason: err?.message || 'DEEP_VERIFY_ERROR', label: 'Deep: not available' }
          });
        }
      })();
      return true;
    }
    if (message.type === 'PHERO_CANCEL_DEEP_VERIFY') {
      sendResponse(typeof cancelDeepVerify === 'function' ? cancelDeepVerify() : { success: false });
      return false;
    }
    if (message.type === 'PHERO_FINISH_CAPTURE_EARLY') {
      sendResponse(finishActiveCaptureEarly());
      return false;
    }
    if (message.type === 'PHERO_CANCEL_CAPTURE') {
      sendResponse(cancelActiveOperations());
      return false;
    }
    if (message.type === 'PHERO_CAPTURE_CONVERSATION') {
      (async () => {
        try {
          const adapter = await loadContentAdapter(adapterMeta.id);
          const extraction = await runCaptureWithProgress(adapter, {
            resumeFromCache: Boolean(message.resumeFromCache),
            forceCrossCheck: Boolean(message.forceCrossCheck)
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
          const timestamps = msgs
            .map(m => normalizeTimestampToMs(m?.create_time ?? m?.timestamp))
            .filter(t => t !== null);
          const newestTs = timestamps.length > 0 ? Math.max(...timestamps) : null;
          const dateRange = timestamps.length > 0 ? { start: Math.min(...timestamps), end: newestTs } : null;
          sendResponse({
            success: true,
            summary: {
              title: extraction.conversation.title,
              completeness: extraction.completeness || (extraction.isComplete ? 'COMPLETE' : 'PARTIAL'),
              reasonCode: extraction.reasonCode || null,
              isComplete: extraction.isComplete,
              method: extraction.method || 'DOM',
              verificationLevel: extraction.verificationLevel || null,
              hasExplicitEnd: extraction.hasExplicitEnd,
              warnings: extraction.warnings || (extraction.warning ? [extraction.warning] : []),
              warning: extraction.warning,
              stats: extraction.stats || { messages: msgs.length, codeBlocks: 0, images: 0, files: 0, branches: 0 },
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
          const adapter = await loadContentAdapter(adapterMeta.id);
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
          const cached = getLastCapturedExtraction();
          const extraction = (message.useCached && cached) ? cached : await runCaptureWithProgress(await loadContentAdapter(adapterMeta.id));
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
          const cached = getLastCapturedExtraction();
          const extraction = (message.useCached && cached) ? cached : await runCaptureWithProgress(await loadContentAdapter(adapterMeta.id));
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
  };
}
