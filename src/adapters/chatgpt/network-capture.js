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
      ...(apiResult.rawMessages ? { rawMessages: apiResult.rawMessages } : {}),
      ...(apiResult.rawChain ? { rawChain: apiResult.rawChain } : {}),
      conversationId: apiResult.conversationId,
      title: apiResult.title,
      totalMessages: apiResult.messages.length,
      completeness: apiResult.completeness,
      ...(apiResult.verificationLevel ? { verificationLevel: apiResult.verificationLevel } : {}),
      ...(apiResult.hasExplicitEnd !== undefined ? { hasExplicitEnd: apiResult.hasExplicitEnd } : {}),
      ...(apiResult.pageLog ? { pageLog: apiResult.pageLog } : {}),
      ...(apiResult.v2PayloadKeys ? { v2PayloadKeys: apiResult.v2PayloadKeys } : {}),
      ...(apiResult.reasonCode ? { reasonCode: apiResult.reasonCode } : {}),
      ...(apiResult.reason ? { reason: apiResult.reason } : {}),
      warnings: apiResult.warnings || [],
      branch: apiResult.branch || 'active',
      branchCount: apiResult.branchCount || 0,
      alternateVersionsCount: apiResult.alternateVersionsCount ?? apiResult.branchCount ?? 0,
      roleCounts: apiResult.roleCounts || null,
      verification: apiResult.verification || null,
      verificationReport: apiResult.verificationReport || null,
      endpointVariant: apiResult.endpointVariant || null,
      methodRanges: apiResult.methodRanges || null,
      pageCount: apiResult.pageCount ?? null,
      pageSizes: apiResult.pageSizes || null,
      elapsedMs: apiResult.elapsedMs ?? null,
      ...(apiResult.apiStopInfo ? { apiStopInfo: apiResult.apiStopInfo } : {}),
      ...(apiResult.legacyCrossCheck ? { legacyCrossCheck: apiResult.legacyCrossCheck } : {}),
      ...(Array.isArray(apiResult.trace) ? { trace: apiResult.trace } : {}),
      firstMessageId: apiResult.firstMessageId,
      captureMethod: 'API'
    };
  }

  return apiResult || null;
}
export { normalizeChatGPTMessage };