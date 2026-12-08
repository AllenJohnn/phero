import { detectChatGPTState } from './detector.js';
import { Logger } from '../../shared/logger.js';
export function extractContentBlocksFromElement(element) {
  const blocks = [];
  const children = Array.from(element.children);
  if (children.length === 0) {
    const rawText = element.textContent?.trim() || '';
    if (rawText) {
      blocks.push({
        type: 'text',
        text: rawText
      });
    }
    return blocks;
  }
  for (const child of children) {
    const preEl = child.tagName === 'PRE' ? child : child.querySelector('pre');
    if (preEl) {
      const codeEl = preEl.querySelector('code');
      const codeContent = codeEl ? codeEl.textContent || '' : preEl.textContent || '';
      let language = '';
      if (codeEl) {
        const classNames = codeEl.className || '';
        const langMatch = classNames.match(/language-([a-zA-Z0-9_-]+)/);
        if (langMatch) {
          language = langMatch[1];
        }
      }
      if (!language) {
        const header = preEl.querySelector('.text-xs, div:first-child');
        if (header && header.textContent) {
          const langText = header.textContent.trim().toLowerCase();
          if (langText && !langText.includes('copy') && langText.length < 20) {
            language = langText;
          }
        }
      }
      if (codeContent.trim()) {
        blocks.push({
          type: 'code',
          language,
          code: codeContent.trim()
        });
      }
      continue;
    }
    if (child.tagName === 'IMG') {
      const src = child.getAttribute('src');
      if (src) {
        blocks.push({
          type: 'image',
          url: src,
          alt: child.getAttribute('alt') || undefined
        });
      }
      continue;
    }
    const imgEl = child.querySelector('img');
    if (imgEl) {
      const src = imgEl.getAttribute('src');
      if (src && !src.startsWith('data:image/svg+xml')) {
        blocks.push({
          type: 'image',
          url: src,
          alt: imgEl.getAttribute('alt') || undefined
        });
      }
    }
    const fileEl = child.closest('[data-testid^="attachment-"]') || child.querySelector('[data-testid^="attachment-"]');
    if (fileEl) {
      const name = fileEl.textContent?.trim() || 'attached_file';
      blocks.push({
        type: 'file',
        name
      });
      continue;
    }
    if (child.classList.contains('thought-details') || child.getAttribute('data-testid') === 'thought-block' || child.tagName === 'DETAILS') {
      continue;
    }
    const clone = child.cloneNode(true);
    clone.querySelectorAll('button, svg, [role="button"], .sr-only, details, [data-testid="thought-block"], .citation, sup').forEach(el => el.remove());
    const text = clone.textContent?.trim() || '';
    if (text) {
      blocks.push({
        type: 'text',
        text
      });
    }
  }
  if (blocks.length === 0) {
    const raw = element.textContent?.trim() || '';
    if (raw) {
      blocks.push({
        type: 'text',
        text: raw
      });
    }
  }
  return blocks;
}
import { ChatGPTCaptureStrategy } from './capture.js';
import { CaptureOrchestrator } from '../../core/capture/orchestrator.js';
import { attemptNetworkCapture } from './network-capture.js';
import { buildExtractionResult, COMPLETENESS, CAPTURE_METHOD } from '../../core/capture/result-contract.js';

export async function extractChatGPTConversation(doc, options = {}) {
  const state = detectChatGPTState(doc);
  Logger.info('Extracting ChatGPT conversation', {
    isAvailable: state.isAvailable
  });
  let apiFallbackWarning = null;
  let knownFirstMessageId = options.knownFirstMessageId || null;
  const pageUrl = doc.location?.href || (typeof location !== 'undefined' ? location.href : '');

  if (state.conversationId && !options.forceDom) {
    try {
      const networkResult = await attemptNetworkCapture(pageUrl, {
        fetchImpl: options.fetchImpl,
        onProgress: options.onProgress,
        signal: options.signal,
        maxPages: options.maxPages
      });
      if (networkResult && networkResult.ok && networkResult.messages.length > 0) {
        Logger.info('[PHERO] Network capture succeeded', {
          totalMessages: networkResult.messages.length,
          completeness: networkResult.completeness,
          captureMethod: 'API'
        });
        knownFirstMessageId = networkResult.firstMessageId || knownFirstMessageId;
        return buildExtractionResult({
          conversation: {
            id: state.conversationId,
            title: networkResult.title || state.title || 'ChatGPT Conversation',
            sourceProvider: 'chatgpt',
            createdAt: Date.now(),
            messages: networkResult.messages,
            metadata: {
              url: pageUrl,
              totalDetectedTurns: networkResult.totalMessages,
              extractedTurns: networkResult.messages.length,
              isTruncated: networkResult.completeness !== COMPLETENESS.COMPLETE,
              branches: networkResult.branchCount || 0
            }
          },
          completeness: networkResult.completeness || COMPLETENESS.COMPLETE,
          method: CAPTURE_METHOD.API,
          warnings: networkResult.warnings || [],
          branches: networkResult.branchCount || 0,
          totalTurnsDetected: networkResult.totalMessages
        });
      }
      if (networkResult && networkResult.loggedOut) {
        apiFallbackWarning = 'ChatGPT session unavailable (you may be logged out); fell back to DOM capture.';
      } else if (networkResult && networkResult.reason && networkResult.code !== 'NO_CONVERSATION_ID') {
        apiFallbackWarning = `ChatGPT API capture unavailable (${networkResult.reason}); fell back to DOM capture.`;
      }
      Logger.info('[PHERO] Network capture returned no data, falling back to DOM capture');
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
      Logger.warn('[PHERO] Network capture failed, falling back to DOM capture');
    }
  }

  const strategy = new ChatGPTCaptureStrategy();
  const captureResult = await CaptureOrchestrator.executeCapture(doc, strategy, {
    providerId: 'chatgpt',
    conversationId: state.conversationId,
    title: state.title
  }, {
    skipIncompleteCheck: options.skipIncompleteCheck,
    scrollDelayMs: options.scrollDelayMs,
    onProgress: options.onProgress,
    signal: options.signal,
    knownFirstMessageId
  });
  const warnings = [captureResult.warning, apiFallbackWarning].filter(Boolean);
  const completeness = captureResult.completeness || (captureResult.isComplete ? COMPLETENESS.COMPLETE : COMPLETENESS.PARTIAL);
  return buildExtractionResult({
    conversation: captureResult.conversation,
    completeness,
    method: CAPTURE_METHOD.DOM,
    warnings,
    totalTurnsDetected: captureResult.totalCaptured
  });
}