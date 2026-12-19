/**
 * Single source of truth for Claude DOM selectors and API endpoints.
 * Config version: 2026-12-19 (v0.5.0)
 */
export const CLAUDE_CONFIG = {
  provider: 'claude',
  version: '2026-12-19',
  api: {
    organizations: ['/api/organizations'],
    conversation: ['/api/organizations/{orgId}/chat_conversations/{id}?tree=True&rendering_mode=messages&render_all_tools=true']
  },
  selectors: {
    composer: [
      'div.ProseMirror[contenteditable="true"]',
      '[data-testid="chat-input"]',
      '[contenteditable="true"][role="textbox"]',
      'textarea[placeholder*="Reply" i]',
      'textarea',
      'div[contenteditable="true"]'
    ],
    fileInput: [
      'input[data-testid="file-upload"]',
      'input[type="file"][accept]',
      'input[type="file"]'
    ],
    attachButton: [
      'button[data-testid="file-upload-button"]',
      'button[aria-label*="Attach" i]',
      'button[aria-label*="Upload" i]',
      'button[aria-label*="Add content" i]'
    ],
    turnContainers: [
      'div[data-test-render-count]',
      'div[data-testid="chat-message"]',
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
    ]
  }
};
