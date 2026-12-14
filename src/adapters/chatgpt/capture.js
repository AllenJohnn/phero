import { extractContentBlocksFromElement } from './extractor.js';
import {
  CHATGPT_LOADING_SELECTORS,
  CHATGPT_LOAD_MORE_SELECTORS,
  selectChatGPTTurnElements,
  extractChatGPTTurnId
} from './selectors.js';
import {
  findActiveScrollContainer,
  executeScrollUp,
  getVisibleTurnRange,
  getScrollMetrics
} from '../../core/capture/scroll-helper.js';
import {
  waitForCaptureCondition,
  hasLoadingIndicator
} from '../../core/capture/wait-helper.js';

export class ChatGPTCaptureStrategy {
  providerId = 'chatgpt';

  async hydrateEmptyShells(doc, options = {}) {
    const { timeoutMs = 1500, signal = null } = options;
    const turnElements = selectChatGPTTurnElements(doc);
    for (const turnEl of turnElements) {
      if (signal?.aborted) break;
      const messageContainer = turnEl.querySelector('div.markdown, div.text-message, [data-message-author-role] > div, div.whitespace-pre-wrap') || turnEl;
      const blocks = extractContentBlocksFromElement(messageContainer);
      if (blocks.length === 0) {
        if (typeof turnEl.scrollIntoView === 'function') {
          try {
            turnEl.scrollIntoView({ block: 'start' });
          } catch {}
        }
        await new Promise(resolve => {
          if (signal?.aborted || timeoutMs <= 0) {
            resolve();
            return;
          }
          let done = false;
          let timer = null;
          let observer = null;
          const finish = () => {
            if (done) return;
            done = true;
            if (timer) clearTimeout(timer);
            if (observer) observer.disconnect();
            signal?.removeEventListener('abort', finish);
            resolve();
          };
          const checkFilled = () => {
            const container = turnEl.querySelector('div.markdown, div.text-message, [data-message-author-role] > div, div.whitespace-pre-wrap') || turnEl;
            if (extractContentBlocksFromElement(container).length > 0) {
              finish();
            }
          };
          const MutationObs = doc.defaultView?.MutationObserver || globalThis.MutationObserver;
          if (MutationObs) {
            observer = new MutationObs(checkFilled);
            observer.observe(turnEl, { childList: true, subtree: true, characterData: true });
          }
          signal?.addEventListener('abort', finish, { once: true });
          timer = setTimeout(finish, timeoutMs);
          checkFilled();
        });
      }
    }
  }

  captureCurrentVisibleMessages(doc) {
    const messages = [];
    const turnElements = selectChatGPTTurnElements(doc);
    let idx = 0;
    for (const turnEl of turnElements) {
      idx++;
      let role = 'user';
      const authorRoleAttr = turnEl.getAttribute('data-message-author-role') ||
        turnEl.querySelector('[data-message-author-role]')?.getAttribute('data-message-author-role');
      const testId = turnEl.getAttribute('data-testid') || '';
      let stableId = extractChatGPTTurnId(turnEl);
      if (!stableId) {
        stableId = `turn-fallback-${idx}`;
      }
      if (authorRoleAttr === 'assistant' || authorRoleAttr === 'user' || authorRoleAttr === 'system') {
        role = authorRoleAttr;
      } else {
        const isAssistant = turnEl.querySelector('[data-message-author-role="assistant"]') || turnEl.querySelector('.agent-turn') || turnEl.querySelector('div.markdown') || testId.includes('assistant');
        const isUser = turnEl.querySelector('[data-message-author-role="user"]') || turnEl.querySelector('.user-turn') || testId.includes('user');
        if (isAssistant) {
          role = 'assistant';
        } else if (isUser) {
          role = 'user';
        } else {
          role = idx % 2 === 1 ? 'user' : 'assistant';
        }
      }
      const messageContainer = turnEl.querySelector('div.markdown, div.text-message, [data-message-author-role] > div, div.whitespace-pre-wrap') || turnEl;
      const content = extractContentBlocksFromElement(messageContainer);
      if (content.length > 0) {
        messages.push({
          id: stableId,
          role,
          content,
          timestamp: Date.now()
        });
      }
    }
    return messages;
  }

  hasLoadMoreControl(doc) {
    try {
      return Boolean(doc.querySelector(CHATGPT_LOAD_MORE_SELECTORS.join(', ')));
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
        'article[data-testid="conversation-turn-0"], article[data-testid="conversation-turn-1"], [data-turn-index="0"]'
      )
    );
  }

  isAtBeginning(doc, messages = [], context = {}) {
    const container = this.getScrollContainer(doc);
    const metrics = getScrollMetrics(container, doc);
    if (!metrics.isAtTop) {
      return false;
    }
    const searchRoot = container && typeof container.querySelector === 'function'
      ? container
      : doc.querySelector('main') || doc.body;
    if (searchRoot && hasLoadingIndicator(searchRoot, CHATGPT_LOADING_SELECTORS)) {
      return false;
    }
    if (this.hasLoadMoreControl(doc)) {
      return false;
    }
    if (this.hasProvenBeginningMarker(doc, messages, context.knownFirstMessageId)) {
      return true;
    }
    // At physical top with no spinner and no load-more control:
    // require quiet-top verification unless explicitly in synchronous/fast mode
    if (context.quietTopElapsedMs !== undefined) {
      return context.quietTopElapsedMs >= (context.quietTopMs ?? 60000);
    }
    return true;
  }

  getScrollContainer(doc) {
    const turnElements = selectChatGPTTurnElements(doc);
    return findActiveScrollContainer(doc, turnElements);
  }

  async scrollUp(container) {
    const doc = (container?.ownerDocument || (typeof document !== 'undefined' ? document : null)) || document;
    let activeContainer = container;
    if (container && 'isConnected' in container && (!container.isConnected || container.scrollHeight <= container.clientHeight)) {
      activeContainer = this.getScrollContainer(doc);
    }
    await executeScrollUp(doc, activeContainer);
  }

  async waitForNewMessages(doc, beforeTurnRange, timeoutMs = 2500, context = {}) {
    const res = await waitForCaptureCondition(doc, {
      container: context.container ?? this.getScrollContainer(doc),
      beforeTurnRange,
      beforeScrollHeight: context.beforeScrollHeight ?? 0,
      hadLoadingBefore: context.hadLoadingBefore ?? hasLoadingIndicator(doc, CHATGPT_LOADING_SELECTORS),
      timeoutMs,
      loadingSelectors: CHATGPT_LOADING_SELECTORS,
      signal: context.signal ?? null
    });
    return res.progressed;
  }
}