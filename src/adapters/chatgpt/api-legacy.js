import { CHATGPT_API_ENDPOINTS } from './api-constants.js';
import { fetchWithRetry } from './api-backoff.js';
import { parseLegacyMappingPayload } from './api-parsers.js';
import { verifyChatGPTCaptureAsync, buildChatGPTReportAsync } from '../../core/capture/verifier-client.js';
import { estimateByteLength } from './api-helpers.js';

export async function buildLegacyMappingResult({
  legacyData,
  conversationId,
  includeToolAndSystem = false,
  domTurnCount = null,
  maxPages,
  maxBytes,
  startTime
}) {
  const parsed = parseLegacyMappingPayload(legacyData, { includeToolAndSystem });
  const elapsedMs = Date.now() - startTime;
  const byteSize = estimateByteLength(legacyData);
  const verification = await verifyChatGPTCaptureAsync({
    rawChain: parsed.rawChain,
    rawMessages: parsed.rawMessages,
    messages: parsed.messages,
    roleCounts: parsed.roleCounts,
    hasPreviousPage: false,
    currentNode: parsed.tailMessageId || parsed.currentNode,
    domTurnCount,
    pages: [{ newIdsAdded: parsed.rawChain.length, overlapCount: 0, byteSize }],
    pageCount: 1,
    totalBytes: byteSize,
    maxPages,
    maxBytes
  });
  const methodRanges = [{ method: 'API_LEGACY', startIndex: 0, endIndex: Math.max(0, parsed.messages.length - 1), count: parsed.messages.length }];
  const verificationReport = await buildChatGPTReportAsync({
    verification,
    messages: parsed.messages,
    rawMessages: parsed.rawMessages,
    roleCounts: parsed.roleCounts,
    pageCount: 1,
    pageSizes: [parsed.rawChain.length],
    elapsedMs,
    endpointVariant: 'legacy_mapping',
    branch: parsed.branch,
    alternateVersionsCount: parsed.alternateVersionsCount,
    methodRanges,
    method: 'API'
  });
  const warnings = verification.checks.filter(c => c.status === 'fail' || c.status === 'warning').map(c => c.detail);
  return {
    ok: true,
    conversationId: legacyData.conversation_id || conversationId,
    title: parsed.title,
    messages: parsed.messages,
    rawMessages: parsed.rawMessages,
    rawChain: parsed.rawChain,
    completeness: verification.status,
    reasonCode: verification.reasonCode,
    warnings,
    branch: parsed.branch,
    branchCount: parsed.branchCount,
    alternateVersionsCount: parsed.alternateVersionsCount,
    roleCounts: parsed.roleCounts,
    verification,
    verificationReport,
    method: 'API',
    endpointVariant: 'legacy_mapping',
    methodRanges,
    pageCount: 1,
    pageSizes: [parsed.rawChain.length],
    elapsedMs,
    firstMessageId: parsed.messages[0]?.id ?? null,
    totalMessages: parsed.messages.length
  };
}

export async function tryLegacyMappingFetch({
  origin,
  conversationId,
  makeAuthInit,
  retryOpts,
  includeToolAndSystem,
  domTurnCount,
  maxPages,
  maxBytes,
  startTime
}) {
  try {
    const legacyRes = await fetchWithRetry(
      `${origin}${CHATGPT_API_ENDPOINTS.CONVERSATION_LEGACY(conversationId)}`,
      makeAuthInit,
      retryOpts
    );
    if (!legacyRes || !legacyRes.ok) return null;
    const legacyData = await legacyRes.json();
    if (!legacyData || !legacyData.mapping || !legacyData.current_node) return null;
    return await buildLegacyMappingResult({
      legacyData,
      conversationId,
      includeToolAndSystem,
      domTurnCount,
      maxPages,
      maxBytes,
      startTime
    });
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    return null;
  }
}
