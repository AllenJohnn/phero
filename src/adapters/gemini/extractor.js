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
export async function extractGeminiConversation(doc, options = {}) {
  const state = detectGeminiState(doc);
  Logger.info('Extracting Gemini conversation', {
    isAvailable: state.isAvailable
  });
  const strategy = new GeminiCaptureStrategy();
  const captureResult = await CaptureOrchestrator.executeCapture(doc, strategy, {
    providerId: 'gemini',
    conversationId: state.conversationId,
    title: state.title
  }, {
    skipIncompleteCheck: options.skipIncompleteCheck
  });
  return {
    conversation: captureResult.conversation,
    isComplete: captureResult.isComplete,
    warning: captureResult.warning,
    totalTurnsDetected: captureResult.totalCaptured
  };
}