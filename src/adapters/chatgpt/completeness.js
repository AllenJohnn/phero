import { COMPLETENESS } from '../../core/capture/result-contract.js';
import { Logger } from '../../shared/logger.js';
import { CHECK_STATUS, REASON_CODES, computeRoleCounts } from '../../core/capture/role-counts.js';
import { sha256HexSync } from './verification-report.js';

export { CHECK_STATUS, REASON_CODES, computeRoleCounts };

const ORDER_TOLERANCE_SECONDS = 2;
const ORDER_HARD_FAIL_SECONDS = 60;

function getMessageRole(msg) {
  return msg?.author?.role ?? msg?.role ?? null;
}

function isHiddenMessage(msg) {
  return msg?.metadata?.is_visually_hidden_from_conversation === true;
}

function isVisibleUserOrAssistant(msg) {
  if (!msg || isHiddenMessage(msg)) return false;
  const role = getMessageRole(msg);
  if (role === null || role === undefined || role === '') return true;
  return role === 'user' || role === 'assistant';
}

function shortIdHashPrefix(id) {
  if (id === null || id === undefined || id === '') return null;
  return sha256HexSync(String(id)).slice(0, 12);
}

function normalizeToSeconds(raw) {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) return null;
  return raw >= 1e12 ? raw / 1000 : raw;
}

function orderChainByParentLinks(chainSource, currentNode) {
  if (!Array.isArray(chainSource) || chainSource.length <= 1) return chainSource;
  const byId = new Map();
  for (const item of chainSource) {
    if (!item?.id || byId.has(item.id)) return chainSource;
    byId.set(item.id, item);
  }
  if (currentNode && byId.has(currentNode)) {
    const ordered = [];
    const visited = new Set();
    let curr = currentNode;
    while (curr && byId.has(curr) && !visited.has(curr)) {
      visited.add(curr);
      const node = byId.get(curr);
      ordered.push(node);
      curr = node.parent !== undefined ? node.parent : node.parent_id;
    }
    if (ordered.length === chainSource.length) {
      ordered.reverse();
      return ordered;
    }
  }
  return chainSource;
}

function isRootOrSystemParent(firstMsg, knownNodeIds = new Set()) {
  if (!firstMsg) return false;
  if (firstMsg.parentIsRoot === true) return true;
  const parent = firstMsg.parent;
  if (parent === null) return true;
  if (typeof parent === 'string' && parent.length > 0) {
    if (parent === 'root' || parent === 'client-created-root' || parent.startsWith('client-created-root')) return true;
    if (knownNodeIds.has(parent)) return true;
  }
  return false;
}

function getNumericTimestamp(msg) {
  const raw = msg?.create_time ?? msg?.timestamp;
  return normalizeToSeconds(raw);
}

/**
 * Independently verifies ChatGPT capture completeness.
 * Returns { status, reasonCode, checks[], warnings[], stats }.
 */
export function verifyCapture(capture = {}) {
  const rawChain = Array.isArray(capture.rawChain) ? capture.rawChain : [];
  const rawMessages = Array.isArray(capture.rawMessages) ? capture.rawMessages : [];
  const messages = Array.isArray(capture.messages) ? capture.messages : [];
  const rawSource = rawChain.length > 0 ? rawChain : rawMessages;
  const currentNode = capture.currentNode ?? null;
  const chainSource = orderChainByParentLinks(rawSource, currentNode);

  // Build role/hidden lookup from rawMessages if rawChain omits author/metadata
  const rawById = new Map();
  for (const rm of rawMessages) {
    if (rm?.id) rawById.set(rm.id, rm);
  }
  const enrichForOrder = item => {
    if (!item) return item;
    const raw = item.id ? rawById.get(item.id) : null;
    if (!raw) return item;
    return {
      ...item,
      author: item.author ?? raw.author,
      role: item.role ?? raw.role,
      metadata: item.metadata ?? raw.metadata
    };
  };

  const hasPreviousPage = capture.hasPreviousPage;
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

  const knownRootNodeIds = new Set(
    Array.isArray(capture.knownRootNodeIds)
      ? capture.knownRootNodeIds
      : capture.knownRootNodeIds instanceof Set
        ? Array.from(capture.knownRootNodeIds)
        : []
  );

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
      detail: 'has_previous_page flag was not provided as an explicit boolean by the source endpoint.'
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
    const parentVal = first.parent !== undefined ? first.parent : first.parent_id;
    const normalizedFirst = {
      ...first,
      parent: parentVal
    };
    if (isRootOrSystemParent(normalizedFirst, knownRootNodeIds)) {
      checks.push({
        id: 'HEAD_IS_ROOT',
        status: CHECK_STATUS.PASS,
        reasonCode: REASON_CODES.OK,
        detail: 'Oldest captured message has positive root evidence (explicit null, client-created-root, or known root node).'
      });
    } else if (parentVal === undefined || parentVal === '') {
      checks.push({
        id: 'HEAD_IS_ROOT',
        status: CHECK_STATUS.UNKNOWN,
        reasonCode: REASON_CODES.HEAD_UNKNOWN,
        detail: 'not available from this endpoint (parent links are not provided).'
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
  } else if (chainSource.length === 1) {
    const firstParent = chainSource[0]?.parent !== undefined ? chainSource[0].parent : chainSource[0]?.parent_id;
    if (firstParent === undefined && chainSource[0]?.parentIsRoot !== true) {
      checks.push({
        id: 'CHAIN_INTEGRITY',
        status: CHECK_STATUS.UNKNOWN,
        reasonCode: REASON_CODES.CHAIN_UNKNOWN,
        detail: 'not available from this endpoint (parent links are not provided).'
      });
    } else {
      checks.push({
        id: 'CHAIN_INTEGRITY',
        status: CHECK_STATUS.PASS,
        reasonCode: REASON_CODES.OK,
        detail: 'Single message chain has explicit parent metadata.'
      });
    }
  } else {
    let firstBreakIndex = -1;
    let missingParentCount = 0;
    for (let i = 1; i < chainSource.length; i++) {
      const prev = chainSource[i - 1];
      const curr = chainSource[i];
      const parentId = curr?.parent !== undefined ? curr.parent : curr?.parent_id;
      if (parentId === undefined || parentId === '') {
        missingParentCount++;
        continue;
      }
      if (parentId === null || parentId !== prev?.id) {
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
    } else if (missingParentCount > 0) {
      checks.push({
        id: 'CHAIN_INTEGRITY',
        status: CHECK_STATUS.UNKNOWN,
        reasonCode: REASON_CODES.CHAIN_UNKNOWN,
        missingParentCount,
        detail: 'not available from this endpoint (parent links are not provided).'
      });
    } else {
      checks.push({
        id: 'CHAIN_INTEGRITY',
        status: CHECK_STATUS.PASS,
        reasonCode: REASON_CODES.OK,
        detail: 'Every message links to the previous message via parent_id.'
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
    let lastIdx = -1;
    let lastMsg = null;
    let tsCount = 0;
    let skippedNullCount = 0;
    let ignoredNonVisibleAnomalyCount = 0;
    let lastAnyTs = null;
    const anomalies = [];

    for (let i = 0; i < chainSource.length; i++) {
      const msg = enrichForOrder(chainSource[i]);
      const rawTs = msg?.create_time ?? msg?.timestamp;
      const ts = getNumericTimestamp(msg);

      if (!isVisibleUserOrAssistant(msg)) {
        if (ts !== null) {
          if (lastAnyTs !== null && (ts < lastAnyTs - ORDER_TOLERANCE_SECONDS || (i + 1 < chainSource.length && getNumericTimestamp(enrichForOrder(chainSource[i + 1])) !== null && getNumericTimestamp(enrichForOrder(chainSource[i + 1])) < ts - ORDER_TOLERANCE_SECONDS))) {
            ignoredNonVisibleAnomalyCount++;
          }
          lastAnyTs = ts;
        }
        continue;
      }

      if (ts === null) {
        skippedNullCount++;
        continue;
      }

      tsCount++;
      lastAnyTs = ts;
      if (lastTs !== null && lastTs - ts > ORDER_TOLERANCE_SECONDS) {
        anomalies.push({
          index: i,
          prevIndex: lastIdx,
          prevRole: getMessageRole(lastMsg) || 'unknown',
          role: getMessageRole(msg) || 'unknown',
          prevIdHashPrefix: shortIdHashPrefix(lastMsg?.id),
          idHashPrefix: shortIdHashPrefix(msg?.id),
          prevCreateTime: lastMsg?.create_time ?? lastMsg?.timestamp ?? null,
          createTime: rawTs ?? null,
          deltaSeconds: Number((ts - lastTs).toFixed(3))
        });
      }
      lastTs = ts;
      lastIdx = i;
      lastMsg = msg;
    }

    if (anomalies.length > 0) {
      const maxDropSeconds = Math.max(...anomalies.map(a => Math.abs(a.deltaSeconds)));
      const maxDropLabel = Number.isInteger(maxDropSeconds) ? maxDropSeconds : Math.round(maxDropSeconds);
      const isHardFail = maxDropSeconds > ORDER_HARD_FAIL_SECONDS;
      checks.push({
        id: 'ORDER',
        status: isHardFail ? CHECK_STATUS.FAIL : CHECK_STATUS.WARNING,
        reasonCode: REASON_CODES.TIMESTAMP_DECREASING,
        firstDecreasingIndex: anomalies[0].index,
        maxDropSeconds,
        anomalies,
        detail: isHardFail
          ? `Message timestamps jumped backwards by ${maxDropLabel}s (exceeds ${ORDER_HARD_FAIL_SECONDS}s limit; possible role grouping or reordering).`
          : `Some replies have timestamps a few seconds out of order (max ${maxDropLabel} s). Message order from ChatGPT is unchanged; this is usually overlapping reasoning/tool steps.`,
        technicalDetail: `create_time decreased by more than ${ORDER_TOLERANCE_SECONDS}s at index ${anomalies[0].index} (max drop ${maxDropSeconds}s, ${anomalies.length} anomaly/anomalies).`
      });
    } else if (skippedNullCount > 0) {
      checks.push({
        id: 'ORDER',
        status: CHECK_STATUS.WARNING,
        reasonCode: chainSource.length > 1 && tsCount < 2 ? REASON_CODES.ORDER_UNKNOWN : REASON_CODES.OK,
        detail: 'Some messages are missing timestamps; message order from ChatGPT is unchanged.',
        technicalDetail: `${skippedNullCount} visible message(s) had null, 0, or missing create_time.`
      });
    } else if (ignoredNonVisibleAnomalyCount > 0) {
      checks.push({
        id: 'ORDER',
        status: CHECK_STATUS.WARNING,
        reasonCode: REASON_CODES.OK,
        detail: 'Some hidden or system messages had out-of-order timestamps and were ignored',
        technicalDetail: `Ignored ${ignoredNonVisibleAnomalyCount} non-visible message(s) with out-of-order create_time.`
      });
    } else if (chainSource.length > 1 && tsCount < 2) {
      checks.push({
        id: 'ORDER',
        status: CHECK_STATUS.WARNING,
        reasonCode: REASON_CODES.ORDER_UNKNOWN,
        detail: 'Some timestamps are unavailable; message order from ChatGPT is unchanged.',
        technicalDetail: 'Insufficient create_time timestamps to verify ordering.'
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
      reasonCode: REASON_CODES.DOM_HAS_MORE,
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
      status: CHECK_STATUS.PASS,
      info: true,
      reasonCode: REASON_CODES.OK,
      domTurnCount,
      capturedVisibleCount: roleCounts.visibleTurns,
      detail: `Captured more visible turns (${roleCounts.visibleTurns}) than currently mounted DOM (${domTurnCount}, virtualized).`
    });
  }

  // Final status strictly requires:
  // - No FAIL in core checks, CURSOR_PROGRESS, or COUNT_CONSISTENCY
  // - No UNKNOWN in core checks (PAGINATION_END, HEAD_IS_ROOT, TAIL_IS_CURRENT, CHAIN_INTEGRITY, NO_DUPLICATES)
  // - At least one strong head proof (explicit has_previous_page === false OR positive HEAD_IS_ROOT)
  // - TAIL_IS_CURRENT === pass AND non-vacuous CHAIN_INTEGRITY === pass
  const coreIds = new Set(['PAGINATION_END', 'HEAD_IS_ROOT', 'TAIL_IS_CURRENT', 'CHAIN_INTEGRITY', 'NO_DUPLICATES']);
  const coreChecks = checks.filter(c => coreIds.has(c.id));
  const firstFail = coreChecks.find(c => c.status === CHECK_STATUS.FAIL);
  const firstUnknown = coreChecks.find(c => c.status === CHECK_STATUS.UNKNOWN);

  const paginationCheck = checks.find(c => c.id === 'PAGINATION_END');
  const headCheck = checks.find(c => c.id === 'HEAD_IS_ROOT');
  const tailCheck = checks.find(c => c.id === 'TAIL_IS_CURRENT');
  const chainCheck = checks.find(c => c.id === 'CHAIN_INTEGRITY');
  const cursorCheck = checks.find(c => c.id === 'CURSOR_PROGRESS');
  const countCheck = checks.find(c => c.id === 'COUNT_CONSISTENCY');

  const orderCheck = checks.find(c => c.id === 'ORDER');

  const hasStrongHeadProof = paginationCheck?.status === CHECK_STATUS.PASS || headCheck?.status === CHECK_STATUS.PASS;
  const hasTailProof = tailCheck?.status === CHECK_STATUS.PASS;
  const hasChainProof = chainCheck?.status === CHECK_STATUS.PASS;

  let status;
  let reasonCode;
  if (firstFail) {
    status = COMPLETENESS.PARTIAL;
    reasonCode = firstFail.reasonCode;
  } else if (orderCheck?.status === CHECK_STATUS.FAIL) {
    status = COMPLETENESS.PARTIAL;
    reasonCode = orderCheck.reasonCode;
  } else if (cursorCheck?.status === CHECK_STATUS.FAIL) {
    status = COMPLETENESS.PARTIAL;
    reasonCode = cursorCheck.reasonCode;
  } else if (countCheck?.status === CHECK_STATUS.FAIL) {
    status = COMPLETENESS.PARTIAL;
    reasonCode = countCheck.reasonCode;
  } else if (firstUnknown) {
    status = COMPLETENESS.UNKNOWN;
    reasonCode = firstUnknown.reasonCode;
  } else if (!hasStrongHeadProof || !hasTailProof || !hasChainProof) {
    status = COMPLETENESS.UNKNOWN;
    reasonCode = !hasStrongHeadProof
      ? REASON_CODES.HEAD_UNKNOWN
      : !hasTailProof
        ? REASON_CODES.TAIL_UNKNOWN
        : REASON_CODES.CHAIN_UNKNOWN;
  } else {
    status = COMPLETENESS.COMPLETE;
    reasonCode = REASON_CODES.OK;
  }

  const warnings = checks
    .filter(c => c.status === CHECK_STATUS.WARNING)
    .map(c => c.detail);

  return {
    status,
    reasonCode,
    checks,
    warnings,
    stats: {
      totalMessages: chainSource.length,
      roleCounts,
      pageCount,
      totalBytes
    }
  };
}
