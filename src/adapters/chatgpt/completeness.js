import { COMPLETENESS } from '../../core/capture/result-contract.js';
import { Logger } from '../../shared/logger.js';

export const CHECK_STATUS = {
  PASS: 'pass',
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
  DOM_COUNT_HIGHER: 'DOM_COUNT_HIGHER',
  DOM_COUNT_DIFFERS: 'DOM_COUNT_DIFFERS',
  DOM_COUNT_UNAVAILABLE: 'DOM_COUNT_UNAVAILABLE',
  EMPTY_CAPTURE: 'EMPTY_CAPTURE',
  AUTH_EXPIRED: 'AUTH_EXPIRED',
  NETWORK_ERROR: 'NETWORK_ERROR',
  ENDPOINT_CHANGED: 'ENDPOINT_CHANGED',
  CURSOR_UNRESOLVED: 'CURSOR_UNRESOLVED',
  CONVERSATION_MODIFIED: 'CONVERSATION_MODIFIED'
};

const ROOT_LIKE_ROLES = new Set(['system']);

function isRootOrSystemParent(firstMsg, knownNodeIds = new Set()) {
  if (!firstMsg) return false;
  const parent = firstMsg.parent;
  if (parent === null || parent === undefined || parent === '') return true;
  if (typeof parent === 'string') {
    if (parent === 'root' || parent.startsWith('client-created-root')) return true;
    // Legacy mapping nodes can have a message-less root node whose id is flagged explicitly
    if (firstMsg.parentIsRoot === true) return true;
    // If the parent is an omitted system/root node explicitly recorded in metadata
    if (knownNodeIds.has(parent) && firstMsg.parentRole && ROOT_LIKE_ROLES.has(firstMsg.parentRole)) return true;
  }
  return false;
}

function getNumericTimestamp(msg) {
  const raw = msg?.create_time ?? msg?.timestamp;
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) return null;
  return raw;
}

export function computeRoleCounts(rawMessages = [], normalizedMessages = []) {
  const counts = {
    user: 0,
    assistant: 0,
    system: 0,
    tool: 0,
    hidden: 0,
    other: 0,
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
      if (role === 'user') {
        counts.user++;
        counts.visibleTurns++;
      } else if (role === 'assistant') {
        counts.assistant++;
        counts.visibleTurns++;
      } else if (role === 'system') {
        counts.system++;
        if (msg.metadata?.is_user_system_message || msg.content?.content_type === 'user_editable_context') {
          counts.visibleTurns++;
        }
      } else if (role === 'tool') {
        counts.tool++;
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
    } else if (role === 'assistant') {
      counts.assistant++;
      counts.visibleTurns++;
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

/**
 * Independently verifies ChatGPT capture completeness.
 * Returns { status, reasonCode, checks[], stats }.
 */
export function verifyCapture(capture = {}) {
  const rawChain = Array.isArray(capture.rawChain) ? capture.rawChain : [];
  const rawMessages = Array.isArray(capture.rawMessages) ? capture.rawMessages : [];
  const messages = Array.isArray(capture.messages) ? capture.messages : [];
  const chainSource = rawChain.length > 0 ? rawChain : rawMessages;

  const hasPreviousPage = capture.hasPreviousPage;
  const currentNode = capture.currentNode ?? null;
  const domTurnCount = typeof capture.domTurnCount === 'number' && Number.isFinite(capture.domTurnCount) && capture.domTurnCount > 0
    ? capture.domTurnCount
    : null;
  const pages = Array.isArray(capture.pages) ? capture.pages : [];
  const seenCursors = Array.isArray(capture.seenCursors) ? capture.seenCursors : [];
  const repeatedCursor = Boolean(capture.repeatedCursor);
  const unresolvedCursor = Boolean(capture.unresolvedCursor);
  const hitPageCap = Boolean(capture.hitPageCap);
  const hitByteCap = Boolean(capture.hitByteCap);
  const maxPages = typeof capture.maxPages === 'number' ? capture.maxPages : null;
  const maxBytes = typeof capture.maxBytes === 'number' ? capture.maxBytes : null;
  const totalBytes = typeof capture.totalBytes === 'number' ? capture.totalBytes : null;
  const stopReasonCode = capture.stopReasonCode || null;

  const checks = [];
  const roleCounts = capture.roleCounts || computeRoleCounts(rawMessages, messages);

  // a) PAGINATION_END
  if (hasPreviousPage === false && !hitPageCap && !hitByteCap && !unresolvedCursor && !stopReasonCode) {
    checks.push({
      id: 'PAGINATION_END',
      status: CHECK_STATUS.PASS,
      reasonCode: REASON_CODES.OK,
      detail: 'Last API response explicitly confirmed has_previous_page === false.'
    });
  } else if (hasPreviousPage === true || hitPageCap || hitByteCap || unresolvedCursor || stopReasonCode) {
    const code = stopReasonCode
      || (hitPageCap ? REASON_CODES.PAGE_LIMIT_EXCEEDED
        : hitByteCap ? REASON_CODES.BYTE_LIMIT_EXCEEDED
        : unresolvedCursor ? REASON_CODES.CURSOR_UNRESOLVED
        : REASON_CODES.PAGINATION_NOT_ENDED);
    checks.push({
      id: 'PAGINATION_END',
      status: CHECK_STATUS.FAIL,
      reasonCode: code,
      detail: `Pagination did not reach has_previous_page === false (${code}).`
    });
  } else {
    checks.push({
      id: 'PAGINATION_END',
      status: CHECK_STATUS.UNKNOWN,
      reasonCode: REASON_CODES.PAGINATION_UNKNOWN,
      detail: 'has_previous_page flag was not provided by the source endpoint.'
    });
  }

  // b) HEAD_IS_ROOT
  if (chainSource.length === 0) {
    checks.push({
      id: 'HEAD_IS_ROOT',
      status: CHECK_STATUS.FAIL,
      reasonCode: REASON_CODES.EMPTY_CAPTURE,
      detail: 'No messages were captured.'
    });
  } else {
    const first = chainSource[0];
    const hasParentField = Object.prototype.hasOwnProperty.call(first, 'parent')
      || Object.prototype.hasOwnProperty.call(first, 'parent_id')
      || first.parentIsRoot === true;
    const normalizedFirst = {
      ...first,
      parent: first.parent !== undefined ? first.parent : first.parent_id
    };
    if (!hasParentField && hasPreviousPage === undefined) {
      checks.push({
        id: 'HEAD_IS_ROOT',
        status: CHECK_STATUS.UNKNOWN,
        reasonCode: REASON_CODES.HEAD_UNKNOWN,
        detail: 'Oldest captured message lacks parent metadata.'
      });
    } else if (isRootOrSystemParent(normalizedFirst)) {
      checks.push({
        id: 'HEAD_IS_ROOT',
        status: CHECK_STATUS.PASS,
        reasonCode: REASON_CODES.OK,
        detail: 'Oldest captured message has no unloaded parent.'
      });
    } else {
      checks.push({
        id: 'HEAD_IS_ROOT',
        status: CHECK_STATUS.FAIL,
        reasonCode: REASON_CODES.HEAD_PARENT_UNLOADED,
        detail: 'Oldest captured message still references an unloaded parent node.'
      });
    }
  }

  // c) TAIL_IS_CURRENT
  if (chainSource.length === 0) {
    checks.push({
      id: 'TAIL_IS_CURRENT',
      status: CHECK_STATUS.FAIL,
      reasonCode: REASON_CODES.EMPTY_CAPTURE,
      detail: 'No messages were captured.'
    });
  } else if (!currentNode) {
    checks.push({
      id: 'TAIL_IS_CURRENT',
      status: CHECK_STATUS.UNKNOWN,
      reasonCode: REASON_CODES.TAIL_UNKNOWN,
      detail: 'current_node was not provided by the source endpoint.'
    });
  } else {
    const last = chainSource[chainSource.length - 1];
    if (last?.id === currentNode) {
      checks.push({
        id: 'TAIL_IS_CURRENT',
        status: CHECK_STATUS.PASS,
        reasonCode: REASON_CODES.OK,
        detail: 'Newest captured message id matches current_node.'
      });
    } else {
      checks.push({
        id: 'TAIL_IS_CURRENT',
        status: CHECK_STATUS.FAIL,
        reasonCode: REASON_CODES.TAIL_MISMATCH,
        detail: 'Newest captured message id does not match current_node.'
      });
    }
  }

  // d) CHAIN_INTEGRITY
  if (chainSource.length === 0) {
    checks.push({
      id: 'CHAIN_INTEGRITY',
      status: CHECK_STATUS.FAIL,
      reasonCode: REASON_CODES.EMPTY_CAPTURE,
      detail: 'No messages were captured.'
    });
  } else {
    let firstBreakIndex = -1;
    let sawAnyParentField = false;
    for (let i = 1; i < chainSource.length; i++) {
      const prev = chainSource[i - 1];
      const curr = chainSource[i];
      const parentId = curr?.parent !== undefined ? curr.parent : curr?.parent_id;
      if (parentId !== undefined) {
        sawAnyParentField = true;
      }
      if (parentId !== undefined && parentId !== null && parentId !== prev?.id) {
        firstBreakIndex = i;
        break;
      }
    }
    if (firstBreakIndex !== -1) {
      checks.push({
        id: 'CHAIN_INTEGRITY',
        status: CHECK_STATUS.FAIL,
        reasonCode: REASON_CODES.CHAIN_BROKEN,
        firstBreakIndex,
        detail: `Parent chain link broke at index ${firstBreakIndex}.`
      });
    } else if (chainSource.length > 1 && !sawAnyParentField) {
      checks.push({
        id: 'CHAIN_INTEGRITY',
        status: CHECK_STATUS.UNKNOWN,
        reasonCode: REASON_CODES.CHAIN_UNKNOWN,
        detail: 'No parent_id links were present on captured messages.'
      });
    } else {
      checks.push({
        id: 'CHAIN_INTEGRITY',
        status: CHECK_STATUS.PASS,
        reasonCode: REASON_CODES.OK,
        detail: 'Every message with a parent_id links to the previous message.'
      });
    }
  }

  // e) NO_DUPLICATES and ORDER
  if (chainSource.length === 0) {
    checks.push({
      id: 'NO_DUPLICATES',
      status: CHECK_STATUS.FAIL,
      reasonCode: REASON_CODES.EMPTY_CAPTURE,
      detail: 'No messages were captured.'
    });
    checks.push({
      id: 'ORDER',
      status: CHECK_STATUS.FAIL,
      reasonCode: REASON_CODES.EMPTY_CAPTURE,
      detail: 'No messages were captured.'
    });
  } else {
    const seenIds = new Set();
    let duplicateCount = 0;
    let firstDupIndex = -1;
    for (let i = 0; i < chainSource.length; i++) {
      const id = chainSource[i]?.id;
      if (!id) continue;
      if (seenIds.has(id)) {
        duplicateCount++;
        if (firstDupIndex === -1) firstDupIndex = i;
      } else {
        seenIds.add(id);
      }
    }
    if (duplicateCount > 0) {
      checks.push({
        id: 'NO_DUPLICATES',
        status: CHECK_STATUS.FAIL,
        reasonCode: REASON_CODES.DUPLICATE_IDS,
        duplicateCount,
        firstDuplicateIndex: firstDupIndex,
        detail: `Detected ${duplicateCount} duplicate message id(s), first at index ${firstDupIndex}.`
      });
    } else {
      checks.push({
        id: 'NO_DUPLICATES',
        status: CHECK_STATUS.PASS,
        reasonCode: REASON_CODES.OK,
        detail: 'All captured message ids are unique.'
      });
    }

    let lastTs = null;
    let tsCount = 0;
    let firstDecreasingIndex = -1;
    for (let i = 0; i < chainSource.length; i++) {
      const ts = getNumericTimestamp(chainSource[i]);
      if (ts === null) continue;
      tsCount++;
      if (lastTs !== null && ts < lastTs) {
        firstDecreasingIndex = i;
        break;
      }
      lastTs = ts;
    }
    if (firstDecreasingIndex !== -1) {
      checks.push({
        id: 'ORDER',
        status: CHECK_STATUS.FAIL,
        reasonCode: REASON_CODES.TIMESTAMP_DECREASING,
        firstDecreasingIndex,
        detail: `create_time decreased at index ${firstDecreasingIndex}.`
      });
    } else if (chainSource.length > 1 && tsCount < 2) {
      checks.push({
        id: 'ORDER',
        status: CHECK_STATUS.UNKNOWN,
        reasonCode: REASON_CODES.ORDER_UNKNOWN,
        detail: 'Insufficient create_time timestamps to verify ordering.'
      });
    } else {
      checks.push({
        id: 'ORDER',
        status: CHECK_STATUS.PASS,
        reasonCode: REASON_CODES.OK,
        detail: 'Message timestamps are non-decreasing.'
      });
    }
  }

  // f) CURSOR_PROGRESS
  let cursorStatus = CHECK_STATUS.PASS;
  let cursorReason = REASON_CODES.OK;
  let cursorDetail = 'Pagination made forward progress within limits.';
  const pageCount = pages.length || capture.pageCount || (chainSource.length > 0 ? 1 : 0);

  if (repeatedCursor) {
    cursorStatus = CHECK_STATUS.FAIL;
    cursorReason = REASON_CODES.CURSOR_REPEATED;
    cursorDetail = 'Pagination cursor repeated before reaching the beginning.';
  } else if (unresolvedCursor) {
    cursorStatus = CHECK_STATUS.FAIL;
    cursorReason = REASON_CODES.CURSOR_MISSING;
    cursorDetail = 'API indicated an earlier page without a usable cursor.';
  } else if (hitPageCap || (maxPages !== null && pageCount > maxPages)) {
    cursorStatus = CHECK_STATUS.FAIL;
    cursorReason = REASON_CODES.PAGE_LIMIT_EXCEEDED;
    cursorDetail = `Pagination exceeded max page limit (${maxPages ?? pageCount}).`;
    Logger.warn('ChatGPT capture hit page limit', { pageCount, maxPages });
  } else if (hitByteCap || (maxBytes !== null && totalBytes !== null && totalBytes > maxBytes)) {
    cursorStatus = CHECK_STATUS.FAIL;
    cursorReason = REASON_CODES.BYTE_LIMIT_EXCEEDED;
    cursorDetail = `Capture exceeded max byte limit (${maxBytes}).`;
    Logger.warn('ChatGPT capture hit byte limit', { totalBytes, maxBytes });
  } else if (pages.length > 0) {
    for (let i = 0; i < pages.length; i++) {
      const p = pages[i];
      if (i > 0 && typeof p?.newIdsAdded === 'number' && p.newIdsAdded <= 0) {
        cursorStatus = CHECK_STATUS.FAIL;
        cursorReason = REASON_CODES.CURSOR_NO_PROGRESS;
        cursorDetail = `Page ${i + 1} added zero new message ids.`;
        break;
      }
      if (typeof p?.overlapCount === 'number' && p.overlapCount > 1) {
        // Log large overlap for diagnosis; still allow if new ids were added
        Logger.warn('ChatGPT page had overlap > 1 message', {
          pageIndex: i + 1,
          overlapCount: p.overlapCount,
          newIdsAdded: p.newIdsAdded
        });
      }
    }
  } else if (seenCursors.length === 0 && hasPreviousPage === undefined) {
    cursorStatus = CHECK_STATUS.UNKNOWN;
    cursorReason = REASON_CODES.PAGINATION_UNKNOWN;
    cursorDetail = 'No cursor pagination telemetry recorded.';
  }
  checks.push({
    id: 'CURSOR_PROGRESS',
    status: cursorStatus,
    reasonCode: cursorReason,
    detail: cursorDetail
  });

  // g) COUNT_CONSISTENCY
  if (domTurnCount === null) {
    checks.push({
      id: 'COUNT_CONSISTENCY',
      status: CHECK_STATUS.UNKNOWN,
      reasonCode: REASON_CODES.DOM_COUNT_UNAVAILABLE,
      detail: 'No visible DOM turn count was provided for comparison.'
    });
  } else if (domTurnCount > roleCounts.visibleTurns) {
    checks.push({
      id: 'COUNT_CONSISTENCY',
      status: CHECK_STATUS.FAIL,
      reasonCode: REASON_CODES.DOM_COUNT_HIGHER,
      domTurnCount,
      capturedVisibleCount: roleCounts.visibleTurns,
      detail: `DOM shows ${domTurnCount} visible turns, more than ${roleCounts.visibleTurns} captured.`
    });
  } else if (domTurnCount === roleCounts.visibleTurns) {
    checks.push({
      id: 'COUNT_CONSISTENCY',
      status: CHECK_STATUS.PASS,
      reasonCode: REASON_CODES.OK,
      domTurnCount,
      capturedVisibleCount: roleCounts.visibleTurns,
      detail: `Captured visible turns (${roleCounts.visibleTurns}) match DOM (${domTurnCount}).`
    });
  } else {
    checks.push({
      id: 'COUNT_CONSISTENCY',
      status: CHECK_STATUS.UNKNOWN,
      reasonCode: REASON_CODES.DOM_COUNT_DIFFERS,
      domTurnCount,
      capturedVisibleCount: roleCounts.visibleTurns,
      detail: `Captured more visible turns (${roleCounts.visibleTurns}) than currently mounted DOM (${domTurnCount}, likely virtualized).`
    });
  }

  // Final status strictly determined by checks a-e (NO_DUPLICATES + ORDER count as e).
  const coreIds = new Set(['PAGINATION_END', 'HEAD_IS_ROOT', 'TAIL_IS_CURRENT', 'CHAIN_INTEGRITY', 'NO_DUPLICATES', 'ORDER']);
  const coreChecks = checks.filter(c => coreIds.has(c.id));
  const firstFail = coreChecks.find(c => c.status === CHECK_STATUS.FAIL);
  const firstUnknown = coreChecks.find(c => c.status === CHECK_STATUS.UNKNOWN);

  // Also fail if CURSOR_PROGRESS explicitly failed (repeated cursor / no progress / limit exceeded)
  const cursorCheck = checks.find(c => c.id === 'CURSOR_PROGRESS');
  const countCheck = checks.find(c => c.id === 'COUNT_CONSISTENCY');

  let status;
  let reasonCode;
  if (firstFail) {
    status = COMPLETENESS.PARTIAL;
    reasonCode = firstFail.reasonCode;
  } else if (cursorCheck?.status === CHECK_STATUS.FAIL) {
    status = COMPLETENESS.PARTIAL;
    reasonCode = cursorCheck.reasonCode;
  } else if (countCheck?.status === CHECK_STATUS.FAIL) {
    status = COMPLETENESS.PARTIAL;
    reasonCode = countCheck.reasonCode;
  } else if (firstUnknown) {
    status = COMPLETENESS.UNKNOWN;
    reasonCode = firstUnknown.reasonCode;
  } else {
    status = COMPLETENESS.COMPLETE;
    reasonCode = REASON_CODES.OK;
  }

  return {
    status,
    reasonCode,
    checks,
    stats: {
      totalMessages: chainSource.length,
      roleCounts,
      pageCount,
      totalBytes
    }
  };
}
