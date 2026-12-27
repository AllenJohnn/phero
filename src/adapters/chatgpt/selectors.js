export const CHATGPT_TURN_SELECTORS = [
  '[data-turn-id]',
  '[data-turn-id-container]',
  '[data-turn-key]',
  '[data-message-author-role]',
  'article[data-testid^="conversation-turn-"]'
];

export const CHATGPT_FALLBACK_TURN_SELECTORS = [
  'div.group\\/conversation-turn',
  'div.w-full.text-token-text-primary'
];

export const CHATGPT_LOADING_SELECTORS = [
  'svg.animate-spin',
  '[data-testid*="loading"]',
  '[data-testid*="spinner"]',
  '[aria-busy="true"]',
  '[role="progressbar"]'
];

export const CHATGPT_LOAD_MORE_SELECTORS = [
  'button[data-testid="load-more-messages"]',
  '.load-earlier-messages',
  'button.load-more',
  '[data-testid="load-earlier-turns"]',
  '[aria-label*="earlier messages" i]',
  '[aria-label*="load more" i]'
];

/**
 * Tries CHATGPT_TURN_SELECTORS in order and returns the first non-empty
 * list of top-level turn elements (filtering nested duplicates).
 */
export function selectChatGPTTurnElements(doc) {
  if (!doc) return [];
  const allGroups = [...CHATGPT_TURN_SELECTORS, ...CHATGPT_FALLBACK_TURN_SELECTORS];
  for (const selector of allGroups) {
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
  composerSelectors: [
    '#prompt-textarea',
    'div[contenteditable="true"][id="prompt-textarea"]',
    'textarea[data-id="root"]'
  ],
  fileInputSelectors: [
    'input[type="file"][data-testid*="file" i]',
    'form input[type="file"]',
    'input[type="file"]'
  ],
  attachButtonSelectors: [
    'button[aria-label*="attach" i]',
    'button[data-testid*="attach" i]',
    'button[aria-label*="upload" i]'
  ],
  chipSelectors: [
    '[data-testid^="attachment-"]',
    '[data-testid="file-thumbnail"]',
    '[aria-label*="Remove file" i]'
  ],
  dropzoneSelectors: [
    '#prompt-textarea',
    'form',
    'main'
  ]
};
