import { fetchChatGPTConversationViaApi } from './api-client.js';
import { extractChatGPTConversationId } from './api-constants.js';
import { parseLegacyMappingPayload, normalizeChatGPTMessage } from './api-parsers.js';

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
      ...(apiResult.reason ? { reason: apiResult.reason } : {}),
      warnings: apiResult.warnings || [],
      branchCount: apiResult.branchCount || 0,
      firstMessageId: apiResult.firstMessageId,
      captureMethod: 'API'
    };
  }

  return apiResult || null;
}
export { normalizeChatGPTMessage };