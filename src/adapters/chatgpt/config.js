/**
 * Single source of truth for ChatGPT DOM selectors and API endpoints.
 * Config version: 2026-12-27 (v0.5.1)
 * Ordered from most-specific/preferred to broadest fallback.
 */
export const CHATGPT_CONFIG = {
  provider: 'chatgpt',
  version: '2026-12-27',
  api: {
    session: ['/api/auth/session'],
    conversationsV2: ['/backend-api/conversations/{id}?include_has_versions=true&num_turns=100'],
    messagesPage: ['/backend-api/conversations/{id}/messages'],
    legacyConversation: ['/backend-api/conversation/{id}']
  },
  selectors: {
    composer: [
      '#prompt-textarea',
      'div[contenteditable="true"][id="prompt-textarea"]',
      'div.ProseMirror[contenteditable="true"]',
      'div[contenteditable="true"][data-id="root"]',
      'textarea[data-id="root"]',
      'textarea[placeholder*="Message" i]',
      'form textarea',
      '[contenteditable="true"][role="textbox"]',
      'div[contenteditable="true"]'
    ],
    fileInput: [
      'input[type="file"][data-testid*="upload" i]',
      'input[type="file"][data-testid*="file" i]',
      'form input[type="file"]',
      'input[type="file"]'
    ],
    attachButton: [
      'button[data-testid="composer-plus-btn"]',
      'button[aria-label*="attach" i]',
      'button[data-testid*="attach" i]',
      'button[aria-label*="upload" i]',
      'button[aria-label*="Add files" i]'
    ],
    turnContainers: [
      'article[data-testid^="conversation-turn"]',
      'article[data-turn-id]',
      '[data-turn-id]',
      '[data-turn-id-container]',
      '[data-turn-key]',
      'div[data-testid^="conversation-turn"]',
      '[data-message-author-role]',
      'article',
      'div.group\\/conversation-turn',
      'div.w-full.text-token-text-primary'
    ],
    messageRoles: [
      '[data-message-author-role]',
      '[data-author-role]'
    ],
    loadMore: [
      'button[data-testid="load-more-messages"]',
      'button[data-testid="load-more"]',
      '.load-earlier-messages',
      'button.load-more',
      '[data-testid="load-earlier-turns"]',
      '[aria-label*="earlier messages" i]',
      '[aria-label*="earlier" i]',
      '[aria-label*="load more" i]'
    ],
    loading: [
      'svg.animate-spin',
      '[data-testid*="loading"]',
      '[data-testid*="spinner"]',
      '[aria-busy="true"]',
      '[role="progressbar"]'
    ],
    chips: [
      '[data-testid^="attachment-"]',
      '[data-testid="file-thumbnail"]',
      '[aria-label*="Remove file" i]'
    ],
    dropzones: [
      '#prompt-textarea',
      'form',
      'main'
    ]
  }
};
