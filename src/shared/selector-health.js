import {
  CHATGPT_TURN_SELECTORS,
  CHATGPT_FALLBACK_TURN_SELECTORS,
  CHATGPT_ATTACHMENT_CONFIG
} from '../adapters/chatgpt/selectors.js';
import { CLAUDE_ATTACHMENT_CONFIG } from '../adapters/claude/selectors.js';
import { GEMINI_ATTACHMENT_CONFIG } from '../adapters/gemini/selectors.js';
import { findActiveScrollContainer, isHtmlElement } from '../core/capture/scroll-helper.js';

export const CLAUDE_TURN_SELECTORS = [
  'div[data-test-render-count]',
  'div[data-testid="chat-message"]',
  'div.group\\/message',
  '.font-user-message',
  '.font-claude-message'
];

export const GEMINI_TURN_SELECTORS = [
  'conversation-turn',
  'div[data-test-id="conversation-turn"]',
  '.conversation-turn',
  'user-query',
  'model-response'
];

const PROVIDER_SELECTOR_MAP = {
  chatgpt: {
    composer: CHATGPT_ATTACHMENT_CONFIG.composerSelectors,
    fileInput: CHATGPT_ATTACHMENT_CONFIG.fileInputSelectors,
    turnContainers: [...CHATGPT_TURN_SELECTORS, ...CHATGPT_FALLBACK_TURN_SELECTORS]
  },
  claude: {
    composer: CLAUDE_ATTACHMENT_CONFIG.composerSelectors,
    fileInput: CLAUDE_ATTACHMENT_CONFIG.fileInputSelectors,
    turnContainers: CLAUDE_TURN_SELECTORS
  },
  gemini: {
    composer: GEMINI_ATTACHMENT_CONFIG.composerSelectors,
    fileInput: GEMINI_ATTACHMENT_CONFIG.fileInputSelectors,
    turnContainers: GEMINI_TURN_SELECTORS
  }
};

function countMatches(doc, selectors = []) {
  if (!doc || !Array.isArray(selectors)) return 0;
  let total = 0;
  for (const sel of selectors) {
    try {
      const list = doc.querySelectorAll(sel);
      if (list && list.length > 0) {
        total = Math.max(total, list.length);
      }
    } catch {}
  }
  return total;
}

export function getTurnElementsForProvider(doc, providerId) {
  const cfg = PROVIDER_SELECTOR_MAP[providerId];
  if (!doc || !cfg) return [];
  for (const sel of cfg.turnContainers) {
    try {
      const list = Array.from(doc.querySelectorAll(sel));
      if (list.length > 0) {
        return list.filter(el => !list.some(other => other !== el && other.contains(el)));
      }
    } catch {}
  }
  return [];
}

/**
 * Checks whether key selector lists match elements on the current provider page.
 * Returns plain PASS / FAIL lines for composer, file input, turn containers, and scroll container.
 */
export function checkSelectorHealth(doc, providerId) {
  const cfg = PROVIDER_SELECTOR_MAP[providerId];
  if (!doc || !cfg) {
    return {
      providerId: providerId || 'unknown',
      allPass: false,
      items: [],
      lines: ['FAIL unsupported provider tab']
    };
  }

  const composerCount = countMatches(doc, cfg.composer);
  const fileInputCount = countMatches(doc, cfg.fileInput);
  const turnElements = getTurnElementsForProvider(doc, providerId);
  const turnCount = turnElements.length;

  let scrollPass = false;
  try {
    const container = findActiveScrollContainer(doc, turnElements);
    if (isHtmlElement(container)) {
      scrollPass = container.scrollHeight > container.clientHeight + 5 || turnCount > 0;
    } else if (doc.documentElement) {
      scrollPass = doc.documentElement.scrollHeight > (doc.defaultView?.innerHeight || 0);
    }
  } catch {}

  const items = [
    { key: 'composer', label: 'composer', pass: composerCount > 0, matchCount: composerCount },
    { key: 'fileInput', label: 'file input', pass: fileInputCount > 0, matchCount: fileInputCount },
    { key: 'turnContainers', label: 'turn containers', pass: turnCount > 0, matchCount: turnCount },
    { key: 'scrollContainer', label: 'scroll container', pass: scrollPass, matchCount: scrollPass ? 1 : 0 }
  ];

  const lines = items.map(item =>
    item.pass
      ? `PASS ${item.label} (${item.matchCount})`
      : `FAIL ${item.label} (0 matches)`
  );

  return {
    providerId,
    allPass: items.every(i => i.pass),
    items,
    lines
  };
}
