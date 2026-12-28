import { detectClaudeState } from './detector.js';
import { Logger } from '../../shared/logger.js';
import { extractOrderedContentBlocks } from '../../shared/dom-utils.js';
import { verifyClaudeCaptureAsync } from '../../core/capture/verifier-client.js';

const CLAUDE_THINKING_SELECTOR = [
  'details',
  '[data-testid="thought-block"]',
  '.thinking-block',
  '.reasoning-summary',
  'div[class*="thinking"]'
];

const CLAUDE_STATIC_NOISE_SELECTOR = [
  'button',
  'svg',
  '[role="button"]',
  '.sr-only',
  '.copy-button',
  '[data-testid="copy-turn-action-button"]',
  '.feedback-container',
  '[data-testid="good-response-turn-action-button"]',
  '[data-testid="bad-response-turn-action-button"]',
  '.retry-button',
  '[data-testid="regenerate-button"]',
  '.citation',
  'sup',
  '.source-panel',
  '[data-testid="citation"]',
  '[data-testid="view-artifact-button"]',
  '.artifact-toggle'
];

const CLAUDE_NOISE_SELECTOR = [...CLAUDE_THINKING_SELECTOR, ...CLAUDE_STATIC_NOISE_SELECTOR].join(', ');
const CLAUDE_NOISE_SELECTOR_WITH_THINKING = CLAUDE_STATIC_NOISE_SELECTOR.join(', ');

const CLAUDE_ARTIFACT_SELECTOR = '[data-testid="artifact-block"], .artifact-container, .artifact-panel, [data-artifact-id], div[class*="artifact"]';
const CLAUDE_FILE_SELECTOR = '.file-attachment, [data-testid="file-attachment"]';

function extractArtifactBlock(artifactEl) {
  const titleEl = artifactEl.querySelector('[data-testid="artifact-title"], .artifact-title, .artifact-name, header, [role="heading"]');
  const artifactTitle = titleEl?.textContent?.trim() || '';
  const contentEl = artifactEl.querySelector('.artifact-content, [data-testid="artifact-content"], .code-content, pre, code');
  const artifactContent = contentEl?.textContent?.trim() || '';
  let artifactType = '';
  const typeAttr = artifactEl.getAttribute('data-artifact-type') || artifactEl.getAttribute('data-type') || '';
  if (typeAttr) {
    artifactType = typeAttr;
  } else if (artifactEl.querySelector('pre, code')) {
    artifactType = 'code';
  } else if (artifactEl.querySelector('svg, canvas')) {
    artifactType = 'visual';
  }
  if (artifactContent) {
    if (artifactType === 'code' || contentEl?.tagName === 'PRE' || contentEl?.tagName === 'CODE') {
      const codeEl = contentEl?.querySelector('code') || contentEl;
      let language = '';
      if (codeEl?.className) {
        const langMatch = codeEl.className.match(/language-([a-zA-Z0-9_-]+)/);
        if (langMatch) language = langMatch[1];
      }
      return {
        type: 'code',
        language,
        code: artifactContent
      };
    }
    const header = artifactTitle ? `=== ARTIFACT: ${artifactTitle} ===\n` : '=== ARTIFACT ===\n';
    return {
      type: 'text',
      text: `${header}${artifactContent}`
    };
  }
  if (artifactTitle) {
    return {
      type: 'text',
      text: `[Artifact: "${artifactTitle}" — content unavailable for automatic transfer]`
    };
  }
  return {
    type: 'text',
    text: '[Artifact omitted: unavailable for automatic transfer]'
  };
}
export function extractClaudeContentBlocks(turnEl, options = {}) {
  return extractOrderedContentBlocks(turnEl, {
    noiseSelector: options.includeThinkingAndTools ? CLAUDE_NOISE_SELECTOR_WITH_THINKING : CLAUDE_NOISE_SELECTOR,
    artifactSelector: CLAUDE_ARTIFACT_SELECTOR,
    extractArtifact: extractArtifactBlock,
    codeContainerSelector: 'div.code-block, pre',
    fileSelector: CLAUDE_FILE_SELECTOR
  });
}
import { ClaudeCaptureStrategy } from './capture.js';
import { CaptureOrchestrator } from '../../core/capture/orchestrator.js';
import { attemptNetworkCapture } from './network-capture.js';
import { buildExtractionResult, CAPTURE_METHOD, COMPLETENESS } from '../../core/capture/result-contract.js';

export async function extractClaudeConversation(doc, options = {}) {
  const state = detectClaudeState(doc);
  Logger.info('Extracting Claude conversation', {
    isAvailable: state.isAvailable,
    messageCount: state.messageCount ?? 0
  });

  const warnings = [];
  const pageUrl = doc?.location?.href || (typeof location !== 'undefined' ? location.href : '');

  if (state.conversationId || /\/chat\/[a-zA-Z0-9-]+/.test(pageUrl)) {
    try {
      const networkResult = await attemptNetworkCapture(pageUrl, {
        fetchImpl: options.fetchImpl,
        signal: options.signal,
        includeThinkingAndTools: options.includeThinkingAndTools,
        onProgress: options.onProgress
      });
      if (networkResult && networkResult.messages.length > 0) {
        Logger.info('[PHERO] Claude network capture succeeded', {
          totalMessages: networkResult.messages.length,
          captureMethod: 'API'
        });
        const verification = await verifyClaudeCaptureAsync({
          messages: networkResult.messages,
          paginationEnd: networkResult.completeness === COMPLETENESS.COMPLETE ? true : (networkResult.completeness === COMPLETENESS.PARTIAL ? false : undefined),
          method: 'API'
        });
        return buildExtractionResult({
          conversation: {
            id: state.conversationId || networkResult.conversationId,
            title: networkResult.title || state.title || 'Claude Conversation',
            sourceProvider: 'claude',
            createdAt: Date.now(),
            messages: networkResult.messages,
            metadata: {
              url: pageUrl,
              totalDetectedTurns: networkResult.totalMessages,
              extractedTurns: networkResult.messages.length,
              isTruncated: networkResult.completeness !== COMPLETENESS.COMPLETE,
              ...(networkResult.branchInfo ? { branchInfo: networkResult.branchInfo } : {})
            }
          },
          completeness: networkResult.completeness || verification.status,
          reasonCode: verification.reasonCode,
          method: CAPTURE_METHOD.API,
          warnings: networkResult.warnings || [],
          branch: networkResult.branch || 'active',
          branches: networkResult.branchCount || 1,
          alternateVersionsCount: networkResult.alternateVersionsCount ?? networkResult.branchInfo?.alternateCount ?? 0,
          branchInfo: networkResult.branchInfo || null,
          roleCounts: verification.stats.roleCounts,
          verification,
          totalTurnsDetected: networkResult.totalMessages
        });
      }
      Logger.info('[PHERO] Claude network capture returned no data, falling back to DOM capture');
    } catch (err) {
      if (err?.name === 'AbortError') {
        throw err;
      }
      const errMsg = err instanceof Error ? err.message : 'Claude API capture failed';
      warnings.push(errMsg);
      Logger.warn('[PHERO] Claude network capture failed, falling back to DOM capture', err);
    }
  }

  const strategy = new ClaudeCaptureStrategy({
    includeThinkingAndTools: Boolean(options.includeThinkingAndTools)
  });
  const captureResult = await CaptureOrchestrator.executeCapture(
    doc,
    strategy,
    {
      providerId: 'claude',
      conversationId: state.conversationId,
      title: state.title
    },
    {
      skipIncompleteCheck: options.skipIncompleteCheck,
      scrollDelayMs: options.scrollDelayMs,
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

  const domVerification = await verifyClaudeCaptureAsync({
    messages: captureResult.conversation?.messages || [],
    reachedTop: captureResult.isComplete,
    hasLoadMore: Boolean(captureResult.warning?.includes('earlier messages')),
    method: 'DOM'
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