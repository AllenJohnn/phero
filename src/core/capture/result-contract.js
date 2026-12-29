export const COMPLETENESS = {
  COMPLETE: 'COMPLETE',
  PARTIAL: 'PARTIAL',
  UNKNOWN: 'UNKNOWN'
};

export const CAPTURE_METHOD = {
  API: 'API',
  DOM: 'DOM'
};

export function computeConversationStats(messages = [], branches = 0) {
  let codeBlocks = 0;
  let images = 0;
  let files = 0;

  for (const msg of messages) {
    const content = Array.isArray(msg?.content) ? msg.content : [];
    for (const block of content) {
      if (block.type === 'code') codeBlocks++;
      else if (block.type === 'image') images++;
      else if (block.type === 'file') files++;
    }
  }

  return {
    messages: messages.length,
    codeBlocks,
    images,
    files,
    branches
  };
}

export function buildExtractionResult({
  conversation,
  completeness = COMPLETENESS.UNKNOWN,
  reasonCode = null,
  method = CAPTURE_METHOD.DOM,
  warnings = [],
  branches = 0,
  branch = 'active',
  alternateVersionsCount,
  branchInfo = null,
  roleCounts = null,
  verification = null,
  verificationReport = null,
  methodRanges = null,
  endpointVariant = null,
  pageCount = null,
  pageSizes = null,
  elapsedMs = null,
  apiStopInfo = null,
  trace = null,
  verificationLevel = null,
  hasExplicitEnd,
  pageLog = null,
  v2PayloadKeys = null,
  totalTurnsDetected
}) {
  const cleanWarnings = (warnings || []).filter(Boolean);
  const messages = conversation?.messages || [];
  const stats = computeConversationStats(messages, branches);
  const isComplete = completeness === COMPLETENESS.COMPLETE;
  const altCount = alternateVersionsCount ?? branches ?? 0;

  return {
    conversation,
    completeness,
    ...(reasonCode ? { reasonCode } : {}),
    method,
    warnings: cleanWarnings,
    stats: {
      ...stats,
      ...(roleCounts ? { roleCounts } : {})
    },
    branch,
    alternateVersionsCount: altCount,
    ...(roleCounts ? { roleCounts } : {}),
    ...(verification ? { verification } : {}),
    ...(verificationReport ? { verificationReport } : {}),
    ...(verificationLevel ? { verificationLevel } : {}),
    ...(hasExplicitEnd !== undefined ? { hasExplicitEnd } : {}),
    ...(Array.isArray(pageLog) ? { pageLog } : {}),
    ...(v2PayloadKeys ? { v2PayloadKeys } : {}),
    ...(methodRanges ? { methodRanges } : {}),
    ...(endpointVariant ? { endpointVariant } : {}),
    ...(pageCount !== null ? { pageCount } : {}),
    ...(pageSizes ? { pageSizes } : {}),
    ...(elapsedMs !== null ? { elapsedMs } : {}),
    ...(apiStopInfo ? { apiStopInfo } : {}),
    ...(Array.isArray(trace) && trace.length > 0 ? { trace } : {}),
    ...(branchInfo ? { branchInfo } : {}),
    // Compatibility fields for existing callers
    isComplete,
    warning: cleanWarnings[0],
    totalTurnsDetected: totalTurnsDetected ?? stats.messages
  };
}
