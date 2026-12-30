/**
 * Single source of truth for Gemini DOM selectors and API endpoints.
 * Config version: 2026-12-27 (v0.5.1)
 */
export const GEMINI_CONFIG = {
  provider: 'gemini',
  version: '2026-12-27',
  api: {
    rpc: ['/_/BardChatUi/data/batchexecute']
  },
  selectors: {
    composer: [
      'rich-textarea div.ql-editor[contenteditable="true"]',
      'div.ql-editor[contenteditable="true"]',
      'rich-textarea div[contenteditable="true"]',
      '.ql-editor[contenteditable="true"]',
      'div[contenteditable="true"][role="textbox"]',
      'div[contenteditable="true"][aria-label*="prompt" i]',
      'div[contenteditable="true"][aria-label*="Ask" i]',
      'div[contenteditable="true"][aria-label*="Gemini" i]',
      '[contenteditable="true"][role="textbox"]',
      'div[contenteditable="true"]',
      'textarea[aria-label*="prompt" i]',
      'textarea[placeholder*="Ask" i]',
      'textarea'
    ],
    fileInput: [
      'uploader input[type="file"]',
      'input[type="file"][name*="file" i]',
      '.input-area input[type="file"]',
      'input[type="file"][accept]',
      'input[type="file"]'
    ],
    attachButton: [
      'button[aria-label*="Upload" i]',
      'button[aria-label*="Add file" i]',
      'button[aria-label*="Attach" i]',
      'button[data-test-id*="upload" i]',
      'button[data-testid*="upload" i]'
    ],
    turnContainers: [
      'conversation-turn',
      'div[data-test-id="conversation-turn"]',
      '.conversation-turn',
      'user-query',
      'model-response',
      '.user-query-container',
      '.response-container',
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
      '.load-earlier-messages',
      '[data-test-id="load-more"]',
      '[data-testid="load-more-messages"]'
    ],
    loading: [
      'svg.animate-spin',
      '[data-testid*="loading"]',
      '[data-testid*="spinner"]',
      '[aria-busy="true"]',
      '[role="progressbar"]',
      'mat-spinner',
      'mat-progress-spinner',
      '.loading-indicator'
    ],
    chips: [
      'file-attachment',
      '.file-attachment-chip',
      '[data-testid="file-attachment"]',
      '.attachment-chip',
      '[aria-label*="Remove file" i]',
      '[data-test-id*="attachment" i]',
      'uploader-file-preview',
      '.file-preview',
      '[aria-label*=".md"]'
    ],
    dropzones: [
      'rich-textarea div.ql-editor[contenteditable="true"]',
      'rich-textarea',
      '.input-area',
      'form'
    ]
  }
};
