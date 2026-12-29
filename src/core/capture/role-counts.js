export const CHECK_STATUS = {
  PASS: 'pass',
  WARNING: 'warning',
  FAIL: 'fail',
  UNKNOWN: 'unknown'
};

export const REASON_CODES = {
  OK: 'OK',
  PAGINATION_NOT_ENDED: 'PAGINATION_NOT_ENDED',
  PAGINATION_UNKNOWN: 'PAGINATION_UNKNOWN',
  HEAD_PARENT_UNLOADED: 'HEAD_PARENT_UNLOADED',
  HEAD_UNKNOWN: 'HEAD_UNKNOWN',
  TAIL_MISMATCH: 'TAIL_MISMATCH',
  TAIL_UNKNOWN: 'TAIL_UNKNOWN',
  CHAIN_BROKEN: 'CHAIN_BROKEN',
  CHAIN_UNKNOWN: 'CHAIN_UNKNOWN',
  DUPLICATE_IDS: 'DUPLICATE_IDS',
  TIMESTAMP_DECREASING: 'TIMESTAMP_DECREASING',
  ORDER_UNKNOWN: 'ORDER_UNKNOWN',
  CURSOR_REPEATED: 'CURSOR_REPEATED',
  CURSOR_NO_PROGRESS: 'CURSOR_NO_PROGRESS',
  CURSOR_MISSING: 'CURSOR_MISSING',
  PAGE_LIMIT_EXCEEDED: 'PAGE_LIMIT_EXCEEDED',
  BYTE_LIMIT_EXCEEDED: 'BYTE_LIMIT_EXCEEDED',
  DOM_HAS_MORE: 'DOM_HAS_MORE',
  DOM_COUNT_HIGHER: 'DOM_COUNT_HIGHER',
  DOM_COUNT_DIFFERS: 'DOM_COUNT_DIFFERS',
  DOM_COUNT_UNAVAILABLE: 'DOM_COUNT_UNAVAILABLE',
  LEGACY_MISMATCH: 'LEGACY_MISMATCH',
  NOT_CROSS_CHECKED: 'NOT_CROSS_CHECKED',
  EMPTY_CAPTURE: 'EMPTY_CAPTURE',
  AUTH_EXPIRED: 'AUTH_EXPIRED',
  NETWORK_ERROR: 'NETWORK_ERROR',
  ENDPOINT_CHANGED: 'ENDPOINT_CHANGED',
  CURSOR_UNRESOLVED: 'CURSOR_UNRESOLVED',
  CONVERSATION_MODIFIED: 'CONVERSATION_MODIFIED',
  USER_FINISHED_EARLY: 'USER_FINISHED_EARLY',
  DOM_NO_PROGRESS: 'DOM_NO_PROGRESS',
  ORDER_BROKEN: 'ORDER_BROKEN',
  STAGE_TIMEOUT: 'STAGE_TIMEOUT'
};

export function isToolCallAssistantMessage(msg) {
  if (!msg) return false;
  const role = msg.author?.role ?? msg.role;
  return role === 'assistant' && typeof msg.recipient === 'string' && msg.recipient.trim() !== '' && msg.recipient !== 'all';
}

export function isVisibleUserOrAssistantMessage(msg) {
  if (!msg) return false;
  if (msg.metadata?.is_visually_hidden_from_conversation === true) return false;
  if (isToolCallAssistantMessage(msg)) return false;
  const role = msg.author?.role ?? msg.role;
  return role === 'user' || role === 'assistant';
}

export function computeRoleCounts(rawMessages = [], normalizedMessages = []) {
  const counts = {
    user: 0,
    assistant: 0,
    system: 0,
    toolCalls: 0,
    tool: 0,
    hidden: 0,
    other: 0,
    shownTurns: 0,
    visibleTurns: 0,
    totalRaw: 0
  };

  if (Array.isArray(rawMessages) && rawMessages.length > 0) {
    for (const msg of rawMessages) {
      if (!msg) continue;
      counts.totalRaw++;
      if (msg.metadata?.is_visually_hidden_from_conversation === true) {
        counts.hidden++;
        continue;
      }
      const role = msg.author?.role ?? msg.role;
      if (isToolCallAssistantMessage(msg)) {
        counts.toolCalls++;
      } else if (role === 'tool') {
        counts.tool++;
      } else if (role === 'user') {
        counts.user++;
        counts.visibleTurns++;
        counts.shownTurns++;
      } else if (role === 'assistant') {
        counts.assistant++;
        counts.visibleTurns++;
        counts.shownTurns++;
      } else if (role === 'system') {
        counts.system++;
      } else {
        counts.other++;
      }
    }
    return counts;
  }

  for (const msg of normalizedMessages || []) {
    if (!msg) continue;
    counts.totalRaw++;
    const role = msg.role;
    if (role === 'user') {
      counts.user++;
      counts.visibleTurns++;
      counts.shownTurns++;
    } else if (role === 'assistant') {
      counts.assistant++;
      counts.visibleTurns++;
      counts.shownTurns++;
    } else if (role === 'system') {
      counts.system++;
    } else if (role === 'tool') {
      counts.tool++;
    } else {
      counts.other++;
    }
  }
  return counts;
}
