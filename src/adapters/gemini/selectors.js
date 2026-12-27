import { GEMINI_CONFIG } from './config.js';

export const GEMINI_TURN_SELECTORS = GEMINI_CONFIG.selectors.turnContainers;

export const GEMINI_LOADING_SELECTORS = GEMINI_CONFIG.selectors.loading;

export const GEMINI_LOAD_MORE_SELECTORS = GEMINI_CONFIG.selectors.loadMore;

export function selectGeminiTurnElements(doc) {
  if (!doc) return [];
  const topLevelGroups = [
    GEMINI_CONFIG.selectors.turnContainers.slice(0, 3).join(', '),
    GEMINI_CONFIG.selectors.turnContainers.slice(3).join(', ')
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

export const GEMINI_COMPOSER_SELECTORS = GEMINI_CONFIG.selectors.composer;

export const GEMINI_FILE_INPUT_SELECTORS = GEMINI_CONFIG.selectors.fileInput;

export const GEMINI_ATTACH_BUTTON_SELECTORS = GEMINI_CONFIG.selectors.attachButton;

export const GEMINI_ATTACHMENT_CHIP_SELECTORS = GEMINI_CONFIG.selectors.chips;

export const GEMINI_DROPZONE_SELECTORS = GEMINI_CONFIG.selectors.dropzones;

export const GEMINI_ATTACHMENT_CONFIG = {
  composerSelectors: GEMINI_COMPOSER_SELECTORS,
  fileInputSelectors: GEMINI_FILE_INPUT_SELECTORS,
  attachButtonSelectors: GEMINI_ATTACH_BUTTON_SELECTORS,
  chipSelectors: GEMINI_ATTACHMENT_CHIP_SELECTORS,
  dropzoneSelectors: GEMINI_DROPZONE_SELECTORS
};
