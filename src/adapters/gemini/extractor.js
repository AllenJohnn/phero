import { detectGeminiState } from './detector.js';
import { Logger } from '../../shared/logger.js';
import { extractOrderedContentBlocks } from '../../shared/dom-utils.js';

const GEMINI_NOISE_SELECTOR = [
  'button',
  'svg',
  'mat-icon',
  'expand-code-button',
  '.copy-button',
  'tts-control',
  '.bottom-actions',
  '.feedback-container',
  '.citation',
  'sup',
  '[role="button"]',
  '.sr-only',
  '.hide-from-screen'
].join(', ');

export function extractGeminiContentBlocks(element) {
  return extractOrderedContentBlocks(element, {
    noiseSelector: GEMINI_NOISE_SELECTOR,
    codeContainerSelector: 'code-block, div.code-block, pre',
    fileSelector: 'file-attachment, .file-attachment-chip'
  });
}
import { GeminiCaptureStrategy } from './capture.js';
import { CaptureOrchestrator } from '../../core/capture/orchestrator.js';
import { attemptGeminiRpcCapture } from './rpc-capture.js';
import { buildExtractionResult, CAPTURE_METHOD, COMPLETENESS } from '../../core/capture/result-contract.js';
import { verifyGeminiCaptureAsync } from '../../core/capture/verifier-client.js';

export async function extractGeminiConversation(doc, options = {}) {
  const state = detectGeminiState(doc);
  Logger.info('Extracting Gemini conversation', {
    isAvailable: state.isAvailable
  });

  const warnings = [];
  if (options.experimentalGeminiRpc && state.conversationId) {
    try {
      const rpcResult = await attemptGeminiRpcCapture(doc, state.conversationId, options);
      if (rpcResult && rpcResult.messages.length > 0) {
        const rpcVerification = await verifyGeminiCaptureAsync({
          messages: rpcResult.messages,
          method: 'RPC'
        });
        return buildExtractionResult({
          conversation: {
            id: state.conversationId,
            title: state.title || 'Gemini Conversation',
            sourceProvider: 'gemini',
            createdAt: Date.now(),
            messages: rpcResult.messages,
            metadata: {
              url: doc?.location?.href,
              totalDetectedTurns: rpcResult.messages.length,
              extractedTurns: rpcResult.messages.length,
              isTruncated: false
            }
          },
          completeness: rpcResult.completeness || rpcVerification.status,
          reasonCode: rpcVerification.reasonCode,
          method: CAPTURE_METHOD.API,
          warnings: rpcResult.warnings || [],
          roleCounts: rpcVerification.stats.roleCounts,
          verification: rpcVerification,
          totalTurnsDetected: rpcResult.messages.length
        });
      }
    } catch (err) {
      if (err?.name === 'AbortError') {
        throw err;
      }
      warnings.push(err instanceof Error ? err.message : 'Experimental Gemini RPC failed');
      Logger.warn('[PHERO] Experimental Gemini RPC failed, falling back to DOM capture', err);
    }
  }

  const strategy = new GeminiCaptureStrategy();
  const captureResult = await CaptureOrchestrator.executeCapture(
    doc,
    strategy,
    {
      providerId: 'gemini',
      conversationId: state.conversationId,
      title: state.title
    },
    {
      skipIncompleteCheck: options.skipIncompleteCheck,
      scrollDelayMs: options.scrollDelayMs,
      maxScrollAttempts: options.maxScrollAttempts,
      maxNoProgressMs: options.maxNoProgressMs,
      onProgress: options.onProgress,
      signal: options.signal
    }
  );

  const domWarnings = [];
  if (captureResult.warning) {
    domWarnings.push(captureResult.warning);
  }
  for (const w of warnings) {
    domWarnings.push(w);
  }

  const domVerification = await verifyGeminiCaptureAsync({
    messages: captureResult.conversation?.messages || [],
    method: 'DOM',
    reachedTop: Boolean(captureResult.isComplete),
    quietPeriodProven: Boolean(captureResult.isComplete),
    hasLoadMore: Boolean(typeof strategy.hasLoadMoreControl === 'function' && strategy.hasLoadMoreControl(doc))
  });

  return buildExtractionResult({
    conversation: captureResult.conversation,
    completeness: captureResult.completeness || (captureResult.isComplete ? COMPLETENESS.COMPLETE : COMPLETENESS.PARTIAL),
    reasonCode: domVerification.reasonCode,
    method: CAPTURE_METHOD.DOM,
    warnings: domWarnings,
    roleCounts: domVerification.stats.roleCounts,
    verification: domVerification,
    totalTurnsDetected: captureResult.totalCaptured
  });
}