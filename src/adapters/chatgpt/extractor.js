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
import { extractChatGPTConversationId } from './api-constants.js';
import { computeContentFingerprint, reindexMessages } from '../../core/capture/deduplication.js';
import { buildExtractionResult, COMPLETENESS, CAPTURE_METHOD } from '../../core/capture/result-contract.js';

function createConversationChangedError() {
  const err = new Error('ChatGPT conversation changed mid-capture; capture aborted to prevent mixing conversations.');
  err.name = 'ConversationChangedError';
  err.code = 'CONVERSATION_CHANGED';
  err.conversationChanged = true;
  return err;
}

export function mergeApiAndDomMessages(apiMessages = [], domMessages = []) {
  if (!Array.isArray(domMessages) || domMessages.length === 0) {
    return reindexMessages(apiMessages || []);
  }
  if (!Array.isArray(apiMessages) || apiMessages.length === 0) {
    return reindexMessages(domMessages);
  }

  const apiById = new Map();
  for (const m of apiMessages) {
    if (m?.id) apiById.set(m.id, m);
  }

  const hasSharedId = domMessages.some(m => m?.id && apiById.has(m.id));
  if (hasSharedId) {
    const seenIds = new Set();
    const merged = [];
    for (const domMsg of domMessages) {
      const chosen = domMsg?.id && apiById.has(domMsg.id) ? apiById.get(domMsg.id) : domMsg;
      if (chosen?.id && seenIds.has(chosen.id)) continue;
      if (chosen?.id) seenIds.add(chosen.id);
      merged.push(chosen);
    }
    for (const apiMsg of apiMessages) {
      if (apiMsg?.id && seenIds.has(apiMsg.id)) continue;
      if (apiMsg?.id) seenIds.add(apiMsg.id);
      merged.push(apiMsg);
    }
    return reindexMessages(merged);
  }

  // Fallback: no shared message IDs (e.g., DOM used turn-index IDs). Match contiguous tail/head overlap.
  const domFps = domMessages.map(computeContentFingerprint);
  const apiFps = apiMessages.map(computeContentFingerprint);
  let overlap = 0;
  const maxK = Math.min(domFps.length, apiFps.length);
  for (let k = maxK; k >= 1; k--) {
    let matches = true;
    for (let j = 0; j < k; j++) {
      if (domFps[domFps.length - k + j] !== apiFps[j]) {
        matches = false;
        break;
      }
    }
    if (matches) {
      overlap = k;
      break;
    }
  }
  return reindexMessages([...domMessages.slice(0, domMessages.length - overlap), ...apiMessages]);
}

export async function extractChatGPTConversation(doc, options = {}) {
  const state = detectChatGPTState(doc);
  Logger.info('Extracting ChatGPT conversation', {
    isAvailable: state.isAvailable
  });
  let apiFallbackWarning = null;
  let partialApiResult = null;
  let knownFirstMessageId = options.knownFirstMessageId || null;
  const pageUrl = doc.location?.href || (typeof location !== 'undefined' ? location.href : '');
  const startConversationId = state.conversationId || extractChatGPTConversationId(pageUrl) || null;

  const scopedController = new AbortController();
  const externalSignal = options.signal || null;
  let conversationChanged = false;

  const onExternalAbort = () => scopedController.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      scopedController.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const checkConversationUnchanged = () => {
    if (!startConversationId) return true;
    const liveHref = doc.location?.href || (typeof location !== 'undefined' ? location.href : '');
    const liveId = extractChatGPTConversationId(liveHref);
    if (liveId !== startConversationId) {
      conversationChanged = true;
      scopedController.abort();
      return false;
    }
    return true;
  };

  const win = doc.defaultView || (typeof window !== 'undefined' ? window : null);
  const onPopState = () => checkConversationUnchanged();
  win?.addEventListener?.('popstate', onPopState);
  const navGuardTimer = startConversationId
    ? setInterval(checkConversationUnchanged, 100)
    : null;

  const guardedProgress = progress => {
    if (!checkConversationUnchanged()) return;
    options.onProgress?.(progress);
  };

  try {
    if (state.conversationId && !options.forceDom) {
      try {
        const networkResult = await attemptNetworkCapture(pageUrl, {
          fetchImpl: options.fetchImpl,
          onProgress: guardedProgress,
          signal: scopedController.signal,
          maxPages: options.maxPages,
          sleepFn: options.sleepFn,
          getCurrentUrl: () => doc.location?.href || ''
        });
        if (conversationChanged) {
          throw createConversationChangedError();
        }
        if (networkResult && networkResult.ok && networkResult.messages.length > 0) {
          if (networkResult.reason === 'cursor_unresolved' && !options.skipDomFallback) {
            Logger.info('[PHERO] ChatGPT API cursor unresolved; falling back to DOM engine to capture older turns');
            partialApiResult = networkResult;
            apiFallbackWarning = networkResult.warnings?.[0] || 'ChatGPT API cursor unresolved; fell back to DOM capture.';
          } else {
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
        } else if (networkResult && networkResult.loggedOut) {
          apiFallbackWarning = 'ChatGPT session unavailable (you may be logged out); fell back to DOM capture.';
        } else if (networkResult && networkResult.reason && networkResult.code !== 'NO_CONVERSATION_ID') {
          apiFallbackWarning = `ChatGPT API capture unavailable (${networkResult.reason}); fell back to DOM capture.`;
        }
        if (!partialApiResult) {
          Logger.info('[PHERO] Network capture returned no data, falling back to DOM capture');
        }
      } catch (err) {
        if (conversationChanged || err?.code === 'CONVERSATION_CHANGED') {
          throw createConversationChangedError();
        }
        if (err?.name === 'AbortError') throw err;
        Logger.warn('[PHERO] Network capture failed, falling back to DOM capture');
      }
    }

    if (!checkConversationUnchanged()) {
      throw createConversationChangedError();
    }

    const strategy = new ChatGPTCaptureStrategy();
    const captureResult = await CaptureOrchestrator.executeCapture(doc, strategy, {
      providerId: 'chatgpt',
      conversationId: state.conversationId,
      title: partialApiResult?.title || state.title
    }, {
      skipIncompleteCheck: options.skipIncompleteCheck,
      scrollDelayMs: options.scrollDelayMs,
      onProgress: guardedProgress,
      signal: scopedController.signal,
      knownFirstMessageId
    });

    if (conversationChanged || !checkConversationUnchanged()) {
      throw createConversationChangedError();
    }

    if (partialApiResult) {
      const domMessages = captureResult.conversation?.messages || [];
      const mergedMessages = mergeApiAndDomMessages(partialApiResult.messages, domMessages);
      const domComplete = domMessages.length > 0 && (captureResult.completeness === COMPLETENESS.COMPLETE || captureResult.isComplete);
      const completeness = domComplete ? COMPLETENESS.COMPLETE : COMPLETENESS.PARTIAL;
      const warnings = domComplete
        ? []
        : [captureResult.warning, ...(partialApiResult.warnings || [])].filter(Boolean);

      return buildExtractionResult({
        conversation: {
          id: state.conversationId || partialApiResult.conversationId,
          title: partialApiResult.title || state.title || 'ChatGPT Conversation',
          sourceProvider: 'chatgpt',
          createdAt: Date.now(),
          messages: mergedMessages,
          metadata: {
            url: pageUrl,
            totalDetectedTurns: mergedMessages.length,
            extractedTurns: mergedMessages.length,
            isTruncated: completeness !== COMPLETENESS.COMPLETE,
            branches: partialApiResult.branchCount || 0
          }
        },
        completeness,
        method: domMessages.length > 0 ? CAPTURE_METHOD.DOM : CAPTURE_METHOD.API,
        warnings,
        branches: partialApiResult.branchCount || 0,
        totalTurnsDetected: mergedMessages.length
      });
    }

    const warnings = [captureResult.warning, apiFallbackWarning].filter(Boolean);
    const completeness = captureResult.completeness || (captureResult.isComplete ? COMPLETENESS.COMPLETE : COMPLETENESS.PARTIAL);
    return buildExtractionResult({
      conversation: captureResult.conversation,
      completeness,
      method: CAPTURE_METHOD.DOM,
      warnings,
      totalTurnsDetected: captureResult.totalCaptured
    });
  } finally {
    if (navGuardTimer) clearInterval(navGuardTimer);
    win?.removeEventListener?.('popstate', onPopState);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}
