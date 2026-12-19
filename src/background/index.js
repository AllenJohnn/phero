import { BackgroundHandoffManager } from './handoff-manager.js';
import { HandoffStorageQuotaError } from '../core/storage/handoff-idb.js';
import { Logger } from '../shared/logger.js';
import { verifyCapture } from '../adapters/chatgpt/completeness.js';
import { buildVerificationReport } from '../adapters/chatgpt/verification-report.js';
import { verifyClaudeCapture, verifyGeminiCapture } from '../core/capture/provider-verifier.js';
import { prepareHandoffPreview, launchPreparedHandoff } from '../content/handoff-launcher.js';
import { streamConversationMarkdownParts, DEFAULT_MARKDOWN_PART_BYTES } from '../core/context/markdown-renderer.js';
Logger.info('PHERO background service worker initialized');
const handoffManager = BackgroundHandoffManager.getInstance();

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
            sendResponse(result);
            break;
          }
        case 'PHERO_GET_PENDING_HANDOFF':
          {
            const handoff = await handoffManager.getPendingHandoff(message.destinationProvider, sender?.tab?.id ?? null);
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
            sendResponse({ success: Boolean(verification), verification });
            break;
          }
        case 'PHERO_BUILD_REPORT':
          {
            const report = buildVerificationReport(message.payload || {});
            sendResponse({ success: true, report });
            break;
          }
        case 'PHERO_PREPARE_PREVIEW':
          {
            const { extraction, destinationProvider, options } = message.payload || {};
            const preview = prepareHandoffPreview(extraction, destinationProvider, options || {});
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