import { Logger } from '../../shared/logger.js';
import { fetchChatGPTConversationViaApi } from './api-client.js';
import { extractChatGPTConversationId } from './api-constants.js';
import { parseLegacyMappingPayload, normalizeChatGPTMessage } from './api-parsers.js';
import { validateChatGPTChain } from './api-validator.js';

const PHERO_NETWORK_EVENT = '__phero_chatgpt_conversation_data__';
let cachedConversationData = new Map();
export function installNetworkCaptureListener(doc) {
  doc.addEventListener('__phero_chatgpt_log__', e => {
    Logger.info('[MAIN WORLD] ' + e.detail);
  });
  doc.addEventListener(PHERO_NETWORK_EVENT, e => {
    let data = e.detail;
    if (typeof data === 'string') {
      try {
        data = JSON.parse(data);
      } catch {
        Logger.warn('Failed to parse network capture event detail as JSON');
        return;
      }
    }
    if (data && data.conversation_id) {
      cachedConversationData.set(data.conversation_id, data);
      Logger.info('Intercepted conversation data via network capture', {
        conversationIdPresent: true,
        recordsDetected: Object.keys(data.mapping || {}).length,
        requestStatus: 'SUCCESS',
        captureMethod: 'DATA_LEVEL'
      });
    }
  });
}
export function parseConversationMapping(mapping, currentNode) {
  return parseLegacyMappingPayload({ mapping, current_node: currentNode }).messages;
}

export async function attemptNetworkCapture(url, options = {}) {
  const uuid = extractChatGPTConversationId(url);
  if (!uuid) return null;

  const apiResult = await fetchChatGPTConversationViaApi(url, options);
  if (apiResult && apiResult.ok && apiResult.messages.length > 0) {
    return {
      ok: true,
      messages: apiResult.messages,
      conversationId: apiResult.conversationId,
      title: apiResult.title,
      totalMessages: apiResult.messages.length,
      completeness: apiResult.completeness,
      warnings: apiResult.warnings || [],
      branchCount: apiResult.branchCount || 0,
      firstMessageId: apiResult.firstMessageId,
      captureMethod: 'API'
    };
  }

  // Secondary fallback: passive intercepted data if available in cache
  const cached = cachedConversationData.get(uuid);
  if (cached && cached.mapping && cached.current_node) {
    try {
      const parsed = parseLegacyMappingPayload(cached);
      const validation = validateChatGPTChain({
        rawChain: parsed.rawChain,
        hasPreviousPage: null,
        currentNode: cached.current_node
      });
      return {
        ok: true,
        messages: parsed.messages,
        conversationId: cached.conversation_id || uuid,
        title: parsed.title,
        totalMessages: parsed.messages.length,
        completeness: validation.completeness,
        warnings: validation.warnings,
        branchCount: parsed.branchCount,
        firstMessageId: parsed.messages[0]?.id ?? null,
        captureMethod: 'API'
      };
    } catch (e) {
      Logger.error('Failed to parse cached network capture mapping', e);
    }
  }

  return apiResult || null;
}
export { normalizeChatGPTMessage };