import { extractGeminiContentBlocks } from './extractor.js';
import {
  findActiveScrollContainer,
  executeScrollUp,
  getScrollMetrics,
  getVisibleTurnRange,
  isHtmlElement
} from '../../core/capture/scroll-helper.js';
export class GeminiCaptureStrategy {
  providerId = 'gemini';
  captureCurrentVisibleMessages(doc) {
    const messages = [];
    const turnElements = Array.from(doc.querySelectorAll('conversation-turn, div[data-test-id="conversation-turn"], .conversation-turn'));
    if (turnElements.length > 0) {
      let turnIndex = 0;
      for (const turnEl of turnElements) {
        turnIndex++;
        const isAssistant = turnEl.querySelector('model-response, .response-container, message-content, div.markdown') || turnEl.classList.contains('model-turn');
        const role = isAssistant ? 'assistant' : 'user';
        const bodyContainer = turnEl.querySelector('message-content, .response-container, .query-content, div.markdown') || turnEl;
        const stableId = turnEl.getAttribute('data-test-id') || turnEl.getAttribute('id') || `turn-fallback-${turnIndex}`;
        const content = extractGeminiContentBlocks(bodyContainer);
        if (content.length > 0) {
          messages.push({
            id: stableId,
            role,
            content,
            timestamp: Date.now()
          });
        }
      }
    } else {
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
    }
    return messages;
  }
  isAtBeginning(doc, _messages) {
    const container = this.getScrollContainer(doc);
    const metrics = getScrollMetrics(container, doc);
    if (!metrics.isAtTop) {
      return false;
    }
    const searchRoot = isHtmlElement(container) ? container : doc.querySelector('main') || doc.body;
    if (searchRoot) {
      const loadingEl = searchRoot.querySelector('svg.animate-spin, [data-testid*="loading"], [data-testid*="spinner"], [aria-busy="true"], [role="progressbar"], mat-spinner, .loading-indicator');
      if (loadingEl) return false;
    }
    const topGreeting = doc.querySelector('div.greeting, .gemini-intro-title, div[data-test-id="conversation-title"], .chat-history-start');
    if (topGreeting) {
      return true;
    }
    return metrics.isAtTop;
  }
  getScrollContainer(doc) {
    const turnElements = Array.from(doc.querySelectorAll('conversation-turn, div[data-test-id="conversation-turn"], user-query, model-response'));
    return findActiveScrollContainer(doc, turnElements);
  }
  async scrollUp(container, docArg) {
    const doc = docArg || (isHtmlElement(container) ? container.ownerDocument : typeof document !== 'undefined' ? document : null) || document;
    const turnElements = Array.from(doc.querySelectorAll('conversation-turn, div[data-test-id="conversation-turn"], user-query, model-response'));
    if (turnElements.length > 0 && typeof turnElements[0].scrollIntoView === 'function') {
      try {
        turnElements[0].scrollIntoView({ block: 'start' });
      } catch {}
    }
    await executeScrollUp(doc, container);
  }
  async waitForNewMessages(doc, beforeTurnRange, timeoutMs = 2500) {
    return new Promise(resolve => {
      let timeoutId;
      let observer;
      const check = () => {
        const currentRange = getVisibleTurnRange(doc);
        if (currentRange.earliestTurnId !== 'none' && currentRange.earliestTurnId !== beforeTurnRange.earliestTurnId) {
          cleanup(true);
        }
      };
      const cleanup = result => {
        if (timeoutId) clearTimeout(timeoutId);
        if (observer) observer.disconnect();
        resolve(result);
      };
      observer = new MutationObserver(() => {
        requestAnimationFrame(() => check());
      });
      observer.observe(doc.body, {
        childList: true,
        subtree: true
      });
      check();
      timeoutId = setTimeout(() => {
        cleanup(false);
      }, timeoutMs);
    });
  }
}