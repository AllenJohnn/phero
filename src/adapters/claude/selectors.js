import { CLAUDE_CONFIG } from './config.js';

export const CLAUDE_COMPOSER_SELECTORS = CLAUDE_CONFIG.selectors.composer;

export const CLAUDE_FILE_INPUT_SELECTORS = CLAUDE_CONFIG.selectors.fileInput;

export const CLAUDE_ATTACH_BUTTON_SELECTORS = CLAUDE_CONFIG.selectors.attachButton;

export const CLAUDE_ATTACHMENT_CHIP_SELECTORS = CLAUDE_CONFIG.selectors.chips;

export const CLAUDE_DROPZONE_SELECTORS = CLAUDE_CONFIG.selectors.dropzones;

export const CLAUDE_ATTACHMENT_CONFIG = {
  composerSelectors: CLAUDE_COMPOSER_SELECTORS,
  fileInputSelectors: CLAUDE_FILE_INPUT_SELECTORS,
  attachButtonSelectors: CLAUDE_ATTACH_BUTTON_SELECTORS,
  chipSelectors: CLAUDE_ATTACHMENT_CHIP_SELECTORS,
  dropzoneSelectors: CLAUDE_DROPZONE_SELECTORS
};
