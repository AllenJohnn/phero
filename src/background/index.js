import { BackgroundHandoffManager } from './handoff-manager.js';
import { HandoffStorageQuotaError } from '../core/storage/handoff-idb.js';
import { Logger } from '../shared/logger.js';
import { verifyCapture } from '../adapters/chatgpt/completeness.js';
import { buildVerificationReport } from '../adapters/chatgpt/verification-report.js';
import { verifyClaudeCapture, verifyGeminiCapture } from '../core/capture/provider-verifier.js';
import { prepareHandoffPreview, launchPreparedHandoff } from '../content/handoff-launcher.js';
import { streamConversationMarkdownParts, DEFAULT_MARKDOWN_PART_BYTES } from '../core/context/markdown-renderer.js';
import {
  appendTraceEntry,
  getRecentTrace,
  saveTabReport,
  getTabReport
} from './trace-store.js';
Logger.info('PHERO background service worker initialized');
const handoffManager = BackgroundHandoffManager.getInstance();

if (typeof globalThis.addEventListener === 'function') {
  globalThis.addEventListener('unhandledrejection', event => {
    Logger.error('Unhandled rejection in service worker', event?.reason);
    event?.preventDefault?.();
  });
  globalThis.addEventListener('error', event => {
    Logger.error('Uncaught error in service worker', event?.error || event?.message);
  });
}

if (typeof chrome !== 'undefined' && chrome.runtime?.onStartup) {
  chrome.runtime.onStartup.addListener(() => {
    handoffManager.purgeAllOnStartup().catch(err => Logger.error('Startup purge failed', err));
  });
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || !message.type) return false;
  (async () => {
    try {
      switch (message.type) {
        case 'PHERO_TRACE_LOG':
          {
            const entry = await appendTraceEntry({
              ...(message.entry || {}),
              tabId: message.entry?.tabId ?? sender?.tab?.id ?? null
            });
            sendResponse({ success: true, entry });
            break;
          }
        case 'PHERO_GET_TRACE':
          {
            const trace = await getRecentTrace(message.limit ?? 50, message.tabId ?? null);
            sendResponse({ success: true, trace });
            break;
          }
        case 'PHERO_SAVE_TAB_REPORT':
          {
            const targetTabId = message.tabId ?? sender?.tab?.id ?? null;
            const saved = await saveTabReport(targetTabId, message.report || {});
            await appendTraceEntry({
              stage: 'report',
              event: 'tab_report_saved',
              tabId: targetTabId,
              status: saved.status,
              code: saved.reasonCode
            });
            sendResponse({ success: true, report: saved });
            break;
          }
        case 'PHERO_GET_TAB_REPORT':
          {
            const targetTabId = message.tabId ?? sender?.tab?.id ?? null;
            const stored = await getTabReport(targetTabId);
            sendResponse({
              success: true,
              found: Boolean(stored),
              report: stored ? stored.verificationReport : 'no capture in this tab yet',
              meta: stored
            });
            break;
          }
        case 'PHERO_PUT_HANDOFF_CHUNK':
          {
            try {
              await handoffManager.appendMarkdownChunk(message);
              sendResponse({ success: true });
            } catch (err) {
              const quotaExceeded = err instanceof HandoffStorageQuotaError || err?.code === 'QUOTA_EXCEEDED';
              sendResponse({
                success: false,
                quotaExceeded,
                error: err instanceof Error ? err.message : 'Failed to store handoff chunk'
              });
            }
            break;
          }
        case 'PHERO_START_HANDOFF':
          {
            Logger.info('Received PHERO_START_HANDOFF', {
              source: message.sourceProvider,
              destination: message.destinationProvider
            });
            const result = await handoffManager.startHandoff(message.payload);
            await appendTraceEntry({
              stage: 'handoff',
              event: 'start_handoff',
              tabId: result?.targetTabId ?? sender?.tab?.id ?? null,
              provider: message.payload?.destinationProvider || message.destinationProvider,
              status: result?.success ? 'ok' : 'error'
            });
            sendResponse(result);
            break;
          }
        case 'PHERO_GET_PENDING_HANDOFF':
          {
            const handoff = await handoffManager.getPendingHandoff(message.destinationProvider, sender?.tab?.id ?? null);
            await appendTraceEntry({
              stage: 'handoff',
              event: 'get_pending_handoff',
              tabId: sender?.tab?.id ?? null,
              provider: message.destinationProvider,
              status: handoff ? 'found' : 'empty'
            });
            sendResponse({
              type: 'PHERO_PENDING_HANDOFF_RESPONSE',
              handoff
            });
            break;
          }
        case 'PHERO_GET_HANDOFF_CHUNK':
          {
            const chunkData = await handoffManager.getMarkdownChunk(
              message.handoffId,
              { partIndex: message.partIndex, offset: message.offset },
              sender?.tab?.id ?? null,
              message.destinationProvider ?? null
            );
            await appendTraceEntry({
              stage: 'handoff',
              event: 'get_handoff_chunk',
              tabId: sender?.tab?.id ?? null,
              provider: message.destinationProvider,
              status: chunkData ? 'ok' : 'missing'
            });
            if (!chunkData) {
              sendResponse({ success: false, error: 'Handoff markdown chunk not found or expired' });
            } else {
              sendResponse({ success: true, chunkData });
            }
            break;
          }
        case 'PHERO_CLEAR_HANDOFF':
          {
            await handoffManager.clearHandoff(message.handoffId, message.destinationProvider, sender?.tab?.id ?? null);
            await appendTraceEntry({
              stage: 'handoff',
              event: 'clear_handoff',
              tabId: sender?.tab?.id ?? null,
              provider: message.destinationProvider,
              status: 'ok'
            });
            sendResponse({
              success: true
            });
            break;
          }
        case 'PHERO_VERIFY_CAPTURE':
          {
            const { provider, input } = message.payload || {};
            let verification = null;
            if (provider === 'chatgpt') {
              verification = verifyCapture(input || {});
            } else if (provider === 'claude') {
              verification = verifyClaudeCapture(input || {});
            } else if (provider === 'gemini') {
              verification = verifyGeminiCapture(input || {});
            }
            await appendTraceEntry({
              stage: 'verify',
              event: 'verify_capture',
              tabId: sender?.tab?.id ?? null,
              provider,
              status: verification?.status || 'UNKNOWN',
              code: verification?.reasonCode || null
            });
            sendResponse({ success: Boolean(verification), verification });
            break;
          }
        case 'PHERO_BUILD_REPORT':
          {
            const report = buildVerificationReport(message.payload || {});
            await saveTabReport(sender?.tab?.id ?? null, {
              status: report.status,
              reasonCode: report.reasonCode,
              method: report.method,
              messageCount: report.messageCount,
              verificationReport: report
            });
            await appendTraceEntry({
              stage: 'report',
              event: 'build_report',
              tabId: sender?.tab?.id ?? null,
              status: report.status,
              code: report.reasonCode
            });
            sendResponse({ success: true, report });
            break;
          }
        case 'PHERO_PREPARE_PREVIEW':
          {
            const { extraction, destinationProvider, options } = message.payload || {};
            const preview = prepareHandoffPreview(extraction, destinationProvider, options || {});
            await appendTraceEntry({
              stage: 'handoff',
              event: 'prepare_preview',
              tabId: sender?.tab?.id ?? null,
              provider: destinationProvider,
              status: preview.deliveryMode
            });
            sendResponse({ success: true, preview });
            break;
          }
        case 'PHERO_LAUNCH_HANDOFF':
          {
            const p = message.payload || {};
            const directSend = async msg => {
              if (msg?.type === 'PHERO_PUT_HANDOFF_CHUNK') {
                try {
                  await handoffManager.appendMarkdownChunk(msg);
                  return { success: true };
                } catch (err) {
                  const quotaExceeded = err instanceof HandoffStorageQuotaError || err?.code === 'QUOTA_EXCEEDED';
                  return {
                    success: false,
                    quotaExceeded,
                    error: err instanceof Error ? err.message : 'Failed to store handoff chunk'
                  };
                }
              }
              if (msg?.type === 'PHERO_START_HANDOFF') {
                return handoffManager.startHandoff(msg.payload);
              }
              return { success: false, error: 'Unknown internal handoff message' };
            };
            const preview = prepareHandoffPreview(p.extraction, p.destinationProvider, {
              deliveryMode: p.deliveryMode,
              partSizeBytes: p.partSizeBytes
            });
            const result = await launchPreparedHandoff({
              ...p,
              sendMessageFn: directSend
            });
            await appendTraceEntry({
              stage: 'handoff',
              event: 'launch_handoff',
              tabId: result?.targetTabId ?? sender?.tab?.id ?? null,
              provider: p.destinationProvider,
              status: result?.success ? 'ok' : 'error',
              meta: { partCount: preview.partCount, deliveryMode: preview.deliveryMode }
            });
            sendResponse({
              ...result,
              partCount: preview.partCount,
              shortPrompt: preview.shortPrompt,
              inlinePrompt: preview.inlinePrompt
            });
            break;
          }
        case 'PHERO_RENDER_MARKDOWN':
          {
            const { extraction, partSizeBytes } = message.payload || {};
            const completeness = extraction?.completeness || (extraction?.isComplete ? 'COMPLETE' : 'PARTIAL');
            const parts = Array.from(
              streamConversationMarkdownParts(extraction.conversation, partSizeBytes || DEFAULT_MARKDOWN_PART_BYTES, {
                title: extraction.conversation?.title,
                date: new Date(),
                completeness,
                roleCounts: extraction.roleCounts,
                method: extraction.method,
                alternateVersionsCount: extraction.alternateVersionsCount
              })
            );
            sendResponse({ success: true, parts });
            break;
          }
        default:
          sendResponse({
            error: 'Unknown message type'
          });
          break;
      }
    } catch (err) {
      Logger.error('Error handling background message', err);
      sendResponse({
        error: err instanceof Error ? err.message : 'Unknown background error'
      });
    }
  })();
  return true;
});