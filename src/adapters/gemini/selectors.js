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
