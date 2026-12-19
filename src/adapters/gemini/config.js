/**
 * Single source of truth for Gemini DOM selectors and API endpoints.
 * Config version: 2026-12-19 (v0.5.0)
 */
export const GEMINI_CONFIG = {
  provider: 'gemini',
  version: '2026-12-19',
  api: {
    rpc: ['/_/BardChatUi/data/batchexecute']
  },
  selectors: {
    composer: [
      'rich-textarea div[contenteditable="true"]',
      '.ql-editor[contenteditable="true"]',
      '[contenteditable="true"][role="textbox"]',
      'textarea[aria-label*="prompt" i]',
      'textarea',
      'div[contenteditable="true"]'
    ],
    fileInput: [
      'input[type="file"][accept]',
      'input[type="file"]'
    ],
    attachButton: [
      'button[aria-label*="Upload" i]',
      'button[aria-label*="Attach" i]',
      'button[aria-label*="Add file" i]',
      'button[data-test-id*="upload" i]'
    ],
    turnContainers: [
      'conversation-turn',
      'div[data-test-id="conversation-turn"]',
      'user-query',
      'model-response',
      '.user-query-container, .response-container'
    ],
    messageRoles: [
      'user-query',
      'model-response',
      '[data-test-id="user-query"]',
      '[data-test-id="model-response"]'
    ],
    loadMore: [
      'button[aria-label*="load more" i]',
      'button[aria-label*="earlier" i]',
      'button.load-more',
      '.load-more-button',
      '[data-test-id="load-more"]'
    ]
  }
};
