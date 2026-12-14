export const GEMINI_TURN_SELECTORS = [
  'conversation-turn',
  'div[data-test-id="conversation-turn"]',
  '.conversation-turn',
  'user-query',
  'model-response',
  '.user-query-container',
  '.response-container'
];

export const GEMINI_LOADING_SELECTORS = [
  'svg.animate-spin',
  '[data-testid*="loading"]',
  '[data-testid*="spinner"]',
  '[aria-busy="true"]',
  '[role="progressbar"]',
  'mat-spinner',
  'mat-progress-spinner',
  '.loading-indicator'
];

export const GEMINI_LOAD_MORE_SELECTORS = [
  'button[aria-label*="load more" i]',
  'button[aria-label*="earlier" i]',
  'button.load-more',
  '.load-more-button',
  '.load-earlier-messages',
  '[data-test-id="load-more"]',
  '[data-testid="load-more-messages"]'
];

export function selectGeminiTurnElements(doc) {
  if (!doc) return [];
  const topLevelGroups = [
    'conversation-turn, div[data-test-id="conversation-turn"], .conversation-turn',
    'user-query, model-response, .user-query-container, .response-container, div[data-test-id="user-query"], div[data-test-id="model-response"]'
  ];
  for (const selector of topLevelGroups) {
    try {
      const matched = Array.from(doc.querySelectorAll(selector));
      if (matched.length > 0) {
        return matched.filter(el => !matched.some(other => other !== el && other.contains(el)));
      }
    } catch {}
  }
  return [];
}

export function extractGeminiTurnId(turnEl) {
  if (!turnEl) return '';
  return (
    turnEl.getAttribute('data-turn-id') ||
    turnEl.getAttribute('data-test-id') ||
    turnEl.getAttribute('data-testid') ||
    turnEl.getAttribute('id') ||
    turnEl.querySelector('[data-test-id]')?.getAttribute('data-test-id') ||
    ''
  );
}

export const GEMINI_COMPOSER_SELECTORS = [
  'rich-textarea div.ql-editor[contenteditable="true"]',
  'div.ql-editor[contenteditable="true"]',
  'rich-textarea div[contenteditable="true"]',
  'div[contenteditable="true"][role="textbox"]',
  'div[contenteditable="true"][aria-label*="prompt" i]',
  'div[contenteditable="true"][aria-label*="Ask" i]',
  'div[contenteditable="true"][aria-label*="Gemini" i]',
  'div[contenteditable="true"]',
  'textarea[placeholder*="Ask" i]',
  'textarea'
];

export const GEMINI_FILE_INPUT_SELECTORS = [
  'uploader input[type="file"]',
  'input[type="file"][name*="file" i]',
  '.input-area input[type="file"]',
  'input[type="file"]'
];

export const GEMINI_ATTACH_BUTTON_SELECTORS = [
  'button[aria-label*="upload" i]',
  'button[aria-label*="add file" i]',
  'button[aria-label*="attach" i]',
  'button[data-testid*="upload" i]'
];

export const GEMINI_ATTACHMENT_CHIP_SELECTORS = [
  'file-attachment',
  '.file-attachment-chip',
  '[data-testid="file-attachment"]',
  '.attachment-chip',
  '[aria-label*="Remove file" i]',
  '[data-test-id*="attachment" i]'
];

export const GEMINI_DROPZONE_SELECTORS = [
  'rich-textarea div.ql-editor[contenteditable="true"]',
  'rich-textarea',
  '.input-area',
  'form'
];

export const GEMINI_ATTACHMENT_CONFIG = {
  composerSelectors: GEMINI_COMPOSER_SELECTORS,
  fileInputSelectors: GEMINI_FILE_INPUT_SELECTORS,
  attachButtonSelectors: GEMINI_ATTACH_BUTTON_SELECTORS,
  chipSelectors: GEMINI_ATTACHMENT_CHIP_SELECTORS,
  dropzoneSelectors: GEMINI_DROPZONE_SELECTORS
};
