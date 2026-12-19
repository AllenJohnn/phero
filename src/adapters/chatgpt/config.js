/**
 * Single source of truth for ChatGPT DOM selectors and API endpoints.
 * Config version: 2026-12-19 (v0.5.0)
 * Ordered from most-specific/preferred to broadest fallback.
 */
export const CHATGPT_CONFIG = {
  provider: 'chatgpt',
  version: '2026-12-19',
  api: {
    session: ['/api/auth/session'],
    conversationsV2: ['/backend-api/conversations/{id}?include_has_versions=true&num_turns=100'],
    messagesPage: ['/backend-api/conversations/{id}/messages'],
    legacyConversation: ['/backend-api/conversation/{id}']
  },
  selectors: {
    composer: [
      '#prompt-textarea',
      'div[contenteditable="true"][data-id="root"]',
      'textarea[placeholder*="Message" i]',
      'form textarea',
      '[contenteditable="true"][role="textbox"]',
      'div[contenteditable="true"]'
    ],
    fileInput: [
      'input[type="file"][data-testid*="upload" i]',
      'form input[type="file"]',
      'input[type="file"]'
    ],
    attachButton: [
      'button[data-testid="composer-plus-btn"]',
      'button[aria-label*="Attach" i]',
      'button[aria-label*="Upload" i]',
      'button[aria-label*="Add files" i]'
    ],
    turnContainers: [
      'article[data-testid^="conversation-turn"]',
      'article[data-turn-id]',
      'div[data-testid^="conversation-turn"]',
      '[data-message-author-role]'
    ],
    messageRoles: [
      '[data-message-author-role]',
      '[data-author-role]'
    ],
    loadMore: [
      'button[data-testid="load-more"]',
      'button[aria-label*="earlier" i]',
      'button[aria-label*="load more" i]'
    ]
  }
};
