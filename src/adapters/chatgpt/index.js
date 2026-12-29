import { isChatGPTUrl, detectChatGPTState } from './detector.js';
import { extractChatGPTConversation } from './extractor.js';
import { runDeepVerifyCrossCheck } from './api-client.js';
import { waitForChatGPTInput, injectChatGPT } from './injector.js';
import { startManualScrollDiagnostics } from './diagnostics.js';
import { CHATGPT_ATTACHMENT_CONFIG } from './selectors.js';
if (typeof window !== 'undefined' && process.env.NODE_ENV !== 'production') {
  window.__PHERO_START_DIAGNOSTICS__ = () => {
    startManualScrollDiagnostics(document);
  };
}
export class ChatGPTAdapter {
  id = 'chatgpt';
  name = 'ChatGPT';
  brandColor = '#10A37F';
  hostnames = ['chatgpt.com', 'chat.openai.com'];
  supportedDestinations = ['claude', 'gemini'];
  matches(url) {
    return isChatGPTUrl(url);
  }
  async detectState(doc) {
    return detectChatGPTState(doc);
  }
  async extractConversation(doc, options) {
    return extractChatGPTConversation(doc, options);
  }
  async deepVerify(options) {
    return runDeepVerifyCrossCheck(options);
  }
  getDestinationUrl() {
    return 'https://chatgpt.com/';
  }
  async waitForInputReady(doc, timeoutMs) {
    return waitForChatGPTInput(doc, timeoutMs);
  }
  async injectPrompt(doc, prompt) {
    return injectChatGPT(doc, prompt);
  }
  getAttachmentSelectors() {
    return CHATGPT_ATTACHMENT_CONFIG;
  }
  startDiagnostics(doc) {
    if (process.env.NODE_ENV !== 'production') {
      startManualScrollDiagnostics(doc);
    }
  }
}