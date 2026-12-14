import { Logger } from '../../shared/logger.js';
import {
  selectChatGPTTurnElements,
  extractChatGPTTurnId,
  CHATGPT_LOAD_MORE_SELECTORS
} from '../../adapters/chatgpt/selectors.js';

export function isHtmlElement(el) {
  if (!el || typeof el !== 'object') return false;
  if (typeof HTMLElement !== 'undefined' && el instanceof HTMLElement) return true;
  const win = el.ownerDocument?.defaultView;
  return Boolean(win?.HTMLElement && el instanceof win.HTMLElement);
}

export function isReverseScrollContainer(container) {
  if (!isHtmlElement(container)) {
    return false;
  }
  if (container.scrollTop < 0) return true;
  try {
    const win = container.ownerDocument?.defaultView || (typeof window !== 'undefined' ? window : null);
    const style = win?.getComputedStyle?.(container);
    if (style?.flexDirection === 'column-reverse') return true;
  } catch {}
  return false;
}

export function findActiveScrollContainer(doc, turnElements = []) {
  for (const turnEl of turnElements) {
    let curr = turnEl.parentElement;
    while (curr && curr !== doc.body && curr !== doc.documentElement) {
      const win = doc.defaultView || (typeof window !== 'undefined' ? window : null);
      const style = win?.getComputedStyle ? win.getComputedStyle(curr) : null;
      const overflowY = style ? style.overflowY : '';
      const isScrollableStyle = overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay';
      if (isScrollableStyle && curr.scrollHeight > curr.clientHeight + 5) {
        Logger.info('Found active scroll container via turn ancestor', {
          tagName: curr.tagName,
          className: curr.className?.toString().slice(0, 50),
          scrollHeight: curr.scrollHeight,
          clientHeight: curr.clientHeight,
          scrollTop: curr.scrollTop
        });
        return curr;
      }
      curr = curr.parentElement;
    }
  }
  const candidateSelectors = ['div[class*="react-scroll-to-bottom"]', '[data-testid="scroll-container"]', 'main div.overflow-y-auto', 'div.overflow-y-auto', 'infinite-scroller', 'div.chat-history', 'div.conversation-container', 'main', '[role="main"]'];
  for (const sel of candidateSelectors) {
    try {
      const elements = Array.from(doc.querySelectorAll(sel));
      for (const el of elements) {
        if (el.scrollHeight > el.clientHeight + 5) {
          Logger.info('Found active scroll container via selector', {
            selector: sel,
            scrollHeight: el.scrollHeight,
            clientHeight: el.clientHeight,
            scrollTop: el.scrollTop
          });
          return el;
        }
      }
    } catch {}
  }
  const scrollingEl = doc.scrollingElement || doc.documentElement || doc.body;
  if (scrollingEl && scrollingEl.scrollHeight > scrollingEl.clientHeight + 5) {
    return scrollingEl;
  }
  return typeof window !== 'undefined' ? window : doc.documentElement || doc.body;
}

export function getScrollMetrics(container, doc) {
  const mockIsAtTop = globalThis.PHERO_MOCK_IS_AT_TOP;
  if (isHtmlElement(container)) {
    const isReverse = isReverseScrollContainer(container);
    const maxScroll = Math.max(0, container.scrollHeight - container.clientHeight);
    const minScrollTop = isReverse ? -maxScroll : 0;
    const isAtTop = mockIsAtTop !== undefined
      ? mockIsAtTop
      : isReverse
        ? container.scrollTop <= minScrollTop + 5
        : container.scrollTop <= 5;
    return {
      scrollTop: container.scrollTop,
      scrollHeight: container.scrollHeight,
      clientHeight: container.clientHeight,
      minScrollTop,
      isReverse,
      isAtTop
    };
  }
  const d = doc || (typeof document !== 'undefined' ? document : null);
  if (!d) {
    return {
      scrollTop: 0,
      scrollHeight: 0,
      clientHeight: 0,
      minScrollTop: 0,
      isReverse: false,
      isAtTop: mockIsAtTop !== undefined ? mockIsAtTop : true
    };
  }
  const winScrollY = typeof window !== 'undefined' ? window.scrollY : 0;
  const scrollTop = winScrollY || d.documentElement.scrollTop;
  return {
    scrollTop,
    scrollHeight: d.documentElement.scrollHeight,
    clientHeight: (typeof window !== 'undefined' ? window.innerHeight : 0) || d.documentElement.clientHeight,
    minScrollTop: 0,
    isReverse: false,
    isAtTop: mockIsAtTop !== undefined ? mockIsAtTop : scrollTop <= 5
  };
}

export function getVisibleTurnRange(doc) {
  let turns = selectChatGPTTurnElements(doc);
  if (turns.length === 0) {
    const rawTurns = Array.from(doc.querySelectorAll('div[data-test-render-count], conversation-turn, div[data-test-id="conversation-turn"], .conversation-turn, user-query, model-response'));
    turns = rawTurns.filter(el => !rawTurns.some(other => other !== el && other.contains(el)));
  }
  if (turns.length === 0) {
    return {
      totalTurnsInDom: 0,
      earliestTurnId: 'none',
      latestTurnId: 'none',
      turnIds: []
    };
  }
  const getTurnId = (el, index) => {
    const cgId = extractChatGPTTurnId(el);
    if (cgId) return cgId;
    const directId = el.getAttribute('data-test-id') || el.getAttribute('data-test-render-count');
    if (directId) return directId;
    const childId = el.querySelector('[data-testid]')?.getAttribute('data-testid');
    if (childId) return childId;
    return `turn-dom-${index}`;
  };
  const turnIds = turns.map((t, idx) => getTurnId(t, idx));
  return {
    totalTurnsInDom: turns.length,
    earliestTurnId: turnIds[0] || 'none',
    latestTurnId: turnIds[turnIds.length - 1] || 'none',
    turnIds
  };
}

export async function executeScrollUp(doc, container, options = {}) {
  const loadMoreSelectors = Array.isArray(options.loadMoreSelectors) && options.loadMoreSelectors.length > 0
    ? options.loadMoreSelectors
    : CHATGPT_LOAD_MORE_SELECTORS;
  let turns = selectChatGPTTurnElements(doc);
  if (turns.length === 0) {
    const rawTurns = Array.from(doc.querySelectorAll('div[data-test-render-count], conversation-turn, div[data-test-id="conversation-turn"], .conversation-turn, user-query, model-response'));
    turns = rawTurns.filter(el => !rawTurns.some(other => other !== el && other.contains(el)));
  }
  if (isHtmlElement(container)) {
    const isReverse = isReverseScrollContainer(container);
    const maxScroll = Math.max(0, container.scrollHeight - container.clientHeight);
    const minScrollTop = isReverse ? -maxScroll : 0;
    const beforeTop = container.scrollTop;
    const clientH = container.clientHeight || 800;

    if (turns.length > 0 && typeof turns[0].scrollIntoView === 'function') {
      try {
        turns[0].scrollIntoView({ block: 'start' });
      } catch {}
    }

    // If scrollIntoView did not move toward older edge (already at edge or JSDOM), step scrollTop
    if (container.scrollTop >= beforeTop - 5) {
      let targetScrollTop = beforeTop - clientH * 0.8;
      if (turns.length > 0 && !isReverse) {
        const topTurn = turns[0];
        const containerRect = container.getBoundingClientRect();
        const topTurnRect = topTurn.getBoundingClientRect();
        const relativeTop = topTurnRect.top - containerRect.top;
        const topTurnAbsoluteTop = beforeTop + relativeTop;
        const buffer = 150;
        const smartTarget = topTurnAbsoluteTop - clientH + buffer;
        if (smartTarget < beforeTop) {
          targetScrollTop = Math.max(beforeTop - 15000, smartTarget);
        }
      }
      if (beforeTop < minScrollTop + 50 && maxScroll > 150) {
        container.scrollTop = Math.min(0, minScrollTop + 150);
        container.dispatchEvent(new Event('scroll', { bubbles: true }));
        if (typeof window !== 'undefined') await new Promise(r => setTimeout(r, 30));
      }
      container.scrollTop = Math.max(minScrollTop, targetScrollTop);
    }

    container.dispatchEvent(new Event('scroll', { bubbles: true }));
  } else if (typeof window !== 'undefined') {
    const clientH = window.innerHeight || 800;
    let scrollStep = clientH * 0.8;
    if (turns.length > 0) {
      const topTurn = turns[0];
      if (typeof topTurn.scrollIntoView === 'function') {
        try {
          topTurn.scrollIntoView({ block: 'start' });
        } catch {}
      }
      const topTurnRect = topTurn.getBoundingClientRect();
      const buffer = 150;
      const smartStep = -topTurnRect.top + clientH - buffer;
      if (smartStep > 0) {
        scrollStep = Math.min(15000, Math.max(scrollStep, smartStep));
      }
    }
    window.scrollBy({
      top: -scrollStep,
      behavior: 'auto'
    });
    window.dispatchEvent(new Event('scroll', { bubbles: true }));
  }

  const loadMoreBtn = doc.querySelector(loadMoreSelectors.join(', '));
  if (loadMoreBtn && typeof loadMoreBtn.click === 'function') {
    Logger.info('Clicking "Load earlier messages" button');
    try {
      loadMoreBtn.click();
    } catch (err) {
      Logger.warn('Error clicking load-more button', {
        err: String(err)
      });
    }
  }
  return getScrollMetrics(container, doc);
}