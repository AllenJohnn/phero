/**
 * Single source of truth for Claude DOM selectors and API endpoints.
 * Config version: 2026-12-27 (v0.5.1)
 */
export const CLAUDE_CONFIG = {
  provider: 'claude',
  version: '2026-12-27',
  api: {
    organizations: ['/api/organizations'],
    conversation: ['/api/organizations/{orgId}/chat_conversations/{id}?tree=True&rendering_mode=messages&render_all_tools=true']
  },
  selectors: {
    composer: [
      'div.ProseMirror[contenteditable="true"]',
      '[data-testid="chat-input"]',
      'div[contenteditable="true"][data-placeholder]',
      'fieldset div[contenteditable="true"]',
      '[contenteditable="true"][role="textbox"]',
      'div[contenteditable="true"]',
      'textarea[placeholder*="Reply" i]',
      'textarea'
    ],
    fileInput: [
      'input[data-testid="file-upload"]',
      'input[type="file"][data-testid*="file" i]',
      'input[type="file"][accept]',
      'fieldset input[type="file"]',
      'form input[type="file"]',
      'input[type="file"]'
    ],
    attachButton: [
      'button[data-testid="file-upload-button"]',
      'button[aria-label*="Attach" i]',
      'button[aria-label*="Upload" i]',
      'button[data-testid*="attach" i]',
      'button[data-testid*="file" i]',
      'button[aria-label*="Add content" i]'
    ],
    turnContainers: [
      'div[data-test-render-count]',
      'div[data-testid="chat-message"]',
      'div.group\\/message',
      '.font-claude-message, .font-user-message',
      '[data-testid="user-message"]'
    ],
    messageRoles: [
      '[data-testid="user-message"]',
      '.font-user-message',
      '.font-claude-message',
      '.font-claude-response'
    ],
    loadMore: [
      'button[data-testid="load-more-messages"]',
      '.load-earlier-messages',
      'button[aria-label*="earlier" i]'
    ],
    chips: [
      '[data-testid="file-thumbnail"]',
      '[data-testid="file-attachment"]',
      '.file-attachment',
      '[data-testid*="attachment" i]',
      '[aria-label*="Remove file" i]',
      '[aria-label*="remove attachment" i]'
    ],
    dropzones: [
      'div.ProseMirror[contenteditable="true"]',
      'fieldset',
      'form',
      '[data-testid*="drop" i]'
    ]
  }
};
