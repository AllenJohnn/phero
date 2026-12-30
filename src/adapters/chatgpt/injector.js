import { Logger } from '../../shared/logger.js';
import { CONTINUATION_HEADER_MARKER } from '../../core/context/prompt-builder.js';
import { CHATGPT_CONFIG } from './config.js';
import { waitForComposer } from '../../shared/composer-utils.js';

export function waitForChatGPTInput(doc, timeoutMs = 8000) {
  return waitForComposer(doc, {
    selectors: CHATGPT_CONFIG.selectors.composer,
    providerName: 'ChatGPT',
    timeoutMs
  });
}
export async function injectChatGPT(doc, prompt) {
  try {
    const composer = await waitForChatGPTInput(doc);
    Logger.info('Found ChatGPT composer element');
    composer.focus();
    if (composer instanceof HTMLTextAreaElement) {
      composer.value = prompt;
      composer.dispatchEvent(new Event('input', {
        bubbles: true
      }));
      composer.dispatchEvent(new Event('change', {
        bubbles: true
      }));
    } else {
      composer.textContent = '';
      let inserted = false;
      try {
        inserted = doc.execCommand('insertText', false, prompt);
      } catch { /* ignore */ }
      if (!inserted) {
        composer.textContent = prompt;
        composer.dispatchEvent(new InputEvent('input', {
          bubbles: true,
          cancelable: true,
          inputType: 'insertText',
          data: prompt
        }));
      }
    }
    const currentText = composer.textContent || composer.value || '';
    const verified = currentText.length > 50 && currentText.includes(CONTINUATION_HEADER_MARKER) && currentText.includes('INSTRUCTIONS');
    Logger.info('ChatGPT injection result', {
      verified,
      contentLength: currentText.length
    });
    return {
      success: true,
      verified,
      composerElement: composer
    };
  } catch (error) {
    Logger.error('Failed to inject into ChatGPT', error);
    return {
      success: false,
      verified: false,
      error: error instanceof Error ? error.message : 'Unknown injection error'
    };
  }
}