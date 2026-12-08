export const CLAUDE_COMPOSER_SELECTORS = [
  'div.ProseMirror[contenteditable="true"]',
  'div[contenteditable="true"][data-placeholder]',
  'fieldset div[contenteditable="true"]',
  'div[contenteditable="true"]',
  'textarea[placeholder*="Reply"]',
  'textarea'
];

export const CLAUDE_FILE_INPUT_SELECTORS = [
  'input[type="file"][data-testid*="file" i]',
  'fieldset input[type="file"]',
  'form input[type="file"]',
  'input[type="file"]'
];

export const CLAUDE_ATTACH_BUTTON_SELECTORS = [
  'button[aria-label*="attach" i]',
  'button[aria-label*="upload" i]',
  'button[data-testid*="attach" i]',
  'button[data-testid*="file" i]'
];

export const CLAUDE_ATTACHMENT_CHIP_SELECTORS = [
  '[data-testid="file-thumbnail"]',
  '[data-testid="file-attachment"]',
  '.file-attachment',
  '[data-testid*="attachment" i]',
  '[aria-label*="Remove file" i]',
  '[aria-label*="remove attachment" i]'
];

export const CLAUDE_DROPZONE_SELECTORS = [
  'div.ProseMirror[contenteditable="true"]',
  'fieldset',
  'form',
  '[data-testid*="drop" i]'
];

export const CLAUDE_ATTACHMENT_CONFIG = {
  composerSelectors: CLAUDE_COMPOSER_SELECTORS,
  fileInputSelectors: CLAUDE_FILE_INPUT_SELECTORS,
  attachButtonSelectors: CLAUDE_ATTACH_BUTTON_SELECTORS,
  chipSelectors: CLAUDE_ATTACHMENT_CHIP_SELECTORS,
  dropzoneSelectors: CLAUDE_DROPZONE_SELECTORS
};
