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
  method = CAPTURE_METHOD.DOM,
  warnings = [],
  branches = 0,
  branchInfo = null,
  totalTurnsDetected
}) {
  const cleanWarnings = (warnings || []).filter(Boolean);
  const messages = conversation?.messages || [];
  const stats = computeConversationStats(messages, branches);
  const isComplete = completeness === COMPLETENESS.COMPLETE;

  return {
    conversation,
    completeness,
    method,
    warnings: cleanWarnings,
    stats,
    ...(branchInfo ? { branchInfo } : {}),
    // Compatibility fields for existing callers
    isComplete,
    warning: cleanWarnings[0],
    totalTurnsDetected: totalTurnsDetected ?? stats.messages
  };
}
