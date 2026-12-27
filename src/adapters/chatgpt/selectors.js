import { CHATGPT_CONFIG } from './config.js';

export const CHATGPT_TURN_SELECTORS = CHATGPT_CONFIG.selectors.turnContainers;

export const CHATGPT_FALLBACK_TURN_SELECTORS = [
  'div.group\\/conversation-turn',
  'div.w-full.text-token-text-primary'
];

export const CHATGPT_LOADING_SELECTORS = CHATGPT_CONFIG.selectors.loading;

export const CHATGPT_LOAD_MORE_SELECTORS = CHATGPT_CONFIG.selectors.loadMore;

/**
 * Tries CHATGPT_TURN_SELECTORS in order and returns the first non-empty
 * list of top-level turn elements (filtering nested duplicates).
 */
export function selectChatGPTTurnElements(doc) {
  if (!doc) return [];
  for (const selector of CHATGPT_TURN_SELECTORS) {
    try {
      const matched = Array.from(doc.querySelectorAll(selector));
      if (matched.length > 0) {
        return matched.filter(el => !matched.some(other => other !== el && other.contains(el)));
      }
    } catch {}
  }
  return [];
}

/**
 * Extracts a stable turn/message ID from a matched ChatGPT turn element.
 * Prefers data-message-id so DOM ids align with API message UUIDs.
 */
export function extractChatGPTTurnId(turnEl) {
  if (!turnEl) return '';
  return (
    turnEl.getAttribute('data-message-id') ||
    turnEl.querySelector('[data-message-id]')?.getAttribute('data-message-id') ||
    turnEl.getAttribute('data-turn-id') ||
    turnEl.getAttribute('data-turn-key') ||
    turnEl.getAttribute('data-turn-id-container') ||
    turnEl.querySelector('[data-turn-id]')?.getAttribute('data-turn-id') ||
    (/conversation-turn-\d+/.test(turnEl.getAttribute('data-testid') || '')
      ? turnEl.getAttribute('data-testid')
      : '') ||
    ''
  );
}

export const CHATGPT_ATTACHMENT_CONFIG = {
  composerSelectors: CHATGPT_CONFIG.selectors.composer,
  fileInputSelectors: CHATGPT_CONFIG.selectors.fileInput,
  attachButtonSelectors: CHATGPT_CONFIG.selectors.attachButton,
  chipSelectors: CHATGPT_CONFIG.selectors.chips,
  dropzoneSelectors: CHATGPT_CONFIG.selectors.dropzones
};
