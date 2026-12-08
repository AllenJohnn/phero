import { detectClaudeState } from './detector.js';
import { Logger } from '../../shared/logger.js';
import { extractOrderedContentBlocks } from '../../shared/dom-utils.js';

const CLAUDE_NOISE_SELECTOR = [
  'details',
  '[data-testid="thought-block"]',
  '.thinking-block',
  '.reasoning-summary',
  'div[class*="thinking"]',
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
].join(', ');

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
export function extractClaudeContentBlocks(turnEl) {
  return extractOrderedContentBlocks(turnEl, {
    noiseSelector: CLAUDE_NOISE_SELECTOR,
    artifactSelector: CLAUDE_ARTIFACT_SELECTOR,
    extractArtifact: extractArtifactBlock,
    codeContainerSelector: 'div.code-block, pre',
    fileSelector: CLAUDE_FILE_SELECTOR
  });
}
import { ClaudeCaptureStrategy } from './capture.js';
import { CaptureOrchestrator } from '../../core/capture/orchestrator.js';
import { attemptNetworkCapture } from './network-capture.js';
export async function extractClaudeConversation(doc, options = {}) {
  const state = detectClaudeState(doc);
  Logger.info('Extracting Claude conversation', {
    isAvailable: state.isAvailable,
    messageCount: state.messageCount ?? 0
  });

  if (state.conversationId) {
    try {
      const networkResult = await attemptNetworkCapture(location.href);
      if (networkResult && networkResult.messages.length > 0) {
        Logger.info('[PHERO] Claude network capture succeeded', {
          totalMessages: networkResult.messages.length,
          captureMethod: 'DATA_LEVEL'
        });
        return {
          conversation: {
            id: state.conversationId,
            title: networkResult.title || state.title || 'Claude Conversation',
            sourceProvider: 'claude',
            createdAt: Date.now(),
            messages: networkResult.messages,
            metadata: {
              url: doc.location?.href,
              totalDetectedTurns: networkResult.totalMessages,
              extractedTurns: networkResult.messages.length,
              isTruncated: false
            }
          },
          isComplete: true,
          totalTurnsDetected: networkResult.totalMessages
        };
      }
      Logger.info('[PHERO] Claude network capture returned no data, falling back to DOM capture');
    } catch (err) {
      Logger.warn('[PHERO] Claude network capture failed, falling back to DOM capture', err);
    }
  }

  const strategy = new ClaudeCaptureStrategy();
  const captureResult = await CaptureOrchestrator.executeCapture(doc, strategy, {
    providerId: 'claude',
    conversationId: state.conversationId,
    title: state.title
  }, {
    skipIncompleteCheck: options.skipIncompleteCheck,
    scrollDelayMs: options.scrollDelayMs
  });
  return {
    conversation: captureResult.conversation,
    isComplete: captureResult.isComplete,
    warning: captureResult.warning,
    totalTurnsDetected: captureResult.totalCaptured
  };
}