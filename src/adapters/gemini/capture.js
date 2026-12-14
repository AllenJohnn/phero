import { extractGeminiContentBlocks } from './extractor.js';
import {
  GEMINI_LOADING_SELECTORS,
  GEMINI_LOAD_MORE_SELECTORS,
  selectGeminiTurnElements,
  extractGeminiTurnId
} from './selectors.js';
import {
  findActiveScrollContainer,
  executeScrollUp,
  getScrollMetrics,
  isHtmlElement
} from '../../core/capture/scroll-helper.js';
import {
  waitForCaptureCondition,
  hasLoadingIndicator
} from '../../core/capture/wait-helper.js';

export class GeminiCaptureStrategy {
  providerId = 'gemini';

  captureCurrentVisibleMessages(doc) {
    const messages = [];
    const turnElements = selectGeminiTurnElements(doc);

    if (turnElements.length > 0) {
      let turnIndex = 0;
      for (const turnEl of turnElements) {
        turnIndex++;
        const baseId = extractGeminiTurnId(turnEl) || `turn-fallback-${turnIndex}`;

        const userPart = turnEl.matches('user-query, .user-query-container, div[data-test-id="user-query"]')
          ? turnEl
          : turnEl.querySelector('user-query, .user-query-container, .query-content, div[data-test-id="user-query"]');
        const modelPart = turnEl.matches('model-response, .response-container, div[data-test-id="model-response"]')
          ? turnEl
          : turnEl.querySelector('model-response, .response-container, div[data-test-id="model-response"]');

        // A single <conversation-turn> custom element may wrap both a user query and a model response
        if (userPart && modelPart && userPart !== turnEl && modelPart !== turnEl) {
          const userContent = extractGeminiContentBlocks(userPart);
          if (userContent.length > 0) {
            messages.push({
              id: `${baseId}-user`,
              role: 'user',
              content: userContent,
              timestamp: Date.now()
            });
          }
          const modelBody = modelPart.querySelector('message-content, .markdown') || modelPart;
          const modelContent = extractGeminiContentBlocks(modelBody);
          if (modelContent.length > 0) {
            messages.push({
              id: `${baseId}-model`,
              role: 'assistant',
              content: modelContent,
              timestamp: Date.now()
            });
          }
          continue;
        }

        const isAssistant =
          Boolean(modelPart) ||
          Boolean(turnEl.querySelector('message-content, div.markdown')) ||
          turnEl.classList.contains('model-turn');
        const role = isAssistant ? 'assistant' : 'user';
        const bodyContainer = turnEl.querySelector('message-content, .response-container, .query-content, div.markdown') || turnEl;
        const content = extractGeminiContentBlocks(bodyContainer);
        if (content.length > 0) {
          messages.push({
            id: baseId,
            role,
            content,
            timestamp: Date.now()
          });
        }
      }
      return messages;
    }

    const userElements = Array.from(doc.querySelectorAll('user-query, .user-query-container, div[data-test-id="user-query"]'));
    const assistantElements = Array.from(doc.querySelectorAll('model-response, .response-container, div[data-test-id="model-response"]'));
    const maxLen = Math.max(userElements.length, assistantElements.length);
    for (let i = 0; i < maxLen; i++) {
      if (userElements[i]) {
        const content = extractGeminiContentBlocks(userElements[i]);
        if (content.length > 0) {
          messages.push({
            id: `turn-fallback-user-${i + 1}`,
            role: 'user',
            content,
            timestamp: Date.now()
          });
        }
      }
      if (assistantElements[i]) {
        const content = extractGeminiContentBlocks(assistantElements[i]);
        if (content.length > 0) {
          messages.push({
            id: `turn-fallback-assistant-${i + 1}`,
            role: 'assistant',
            content,
            timestamp: Date.now()
          });
        }
      }
    }
    return messages;
  }

  hasLoadMoreControl(doc) {
    try {
      return Boolean(doc.querySelector(GEMINI_LOAD_MORE_SELECTORS.join(', ')));
    } catch {
      return false;
    }
  }

  hasProvenBeginningMarker(doc, messages = [], knownFirstMessageId = null) {
    if (knownFirstMessageId && messages.some(m => m.id === knownFirstMessageId)) {
      return true;
    }
    return Boolean(
      doc.querySelector(
        'div.greeting, .gemini-intro-title, div[data-test-id="conversation-title"], .chat-history-start, [data-turn-index="0"], [data-test-id="turn-0"]'
      )
    );
  }

  isAtBeginning(doc, messages = [], context = {}) {
    const container = this.getScrollContainer(doc);
    const metrics = getScrollMetrics(container, doc);
    if (!metrics.isAtTop) {
      return false;
    }

    const searchRoot = isHtmlElement(container) ? container : doc.querySelector('main') || doc.body;
    if (searchRoot && hasLoadingIndicator(searchRoot, GEMINI_LOADING_SELECTORS)) {
      return false;
    }
    if (this.hasLoadMoreControl(doc)) {
      return false;
    }
    if (this.hasProvenBeginningMarker(doc, messages, context.knownFirstMessageId)) {
      return true;
    }

    // Require quiet-top verification whenever infinite-scroller or scrollable overflow is present
    const hasInfiniteScroller = Boolean(doc.querySelector('infinite-scroller'));
    const hasScrollableOverflow = metrics.scrollHeight > metrics.clientHeight + 5;
    if (hasInfiniteScroller || hasScrollableOverflow) {
      if (context.quietTopElapsedMs !== undefined) {
        return context.quietTopElapsedMs >= (context.quietTopMs ?? 60000);
      }
      return false;
    }

    return true;
  }

  getScrollContainer(doc) {
    const turnElements = selectGeminiTurnElements(doc);
    return findActiveScrollContainer(doc, turnElements);
  }

  async scrollUp(container, docArg) {
    const doc = docArg || (isHtmlElement(container) ? container.ownerDocument : typeof document !== 'undefined' ? document : null) || document;
    let activeContainer = container;
    if (container && 'isConnected' in container && (!container.isConnected || container.scrollHeight <= container.clientHeight)) {
      activeContainer = this.getScrollContainer(doc);
    }
    await executeScrollUp(doc, activeContainer, {
      loadMoreSelectors: GEMINI_LOAD_MORE_SELECTORS
    });
  }

  async waitForNewMessages(doc, beforeTurnRange, timeoutMs = 2500, context = {}) {
    const res = await waitForCaptureCondition(doc, {
      container: context.container ?? this.getScrollContainer(doc),
      beforeTurnRange,
      beforeScrollHeight: context.beforeScrollHeight ?? 0,
      hadLoadingBefore: context.hadLoadingBefore ?? hasLoadingIndicator(doc, GEMINI_LOADING_SELECTORS),
      timeoutMs,
      loadingSelectors: GEMINI_LOADING_SELECTORS,
      signal: context.signal ?? null
    });
    return res.progressed;
  }
}
