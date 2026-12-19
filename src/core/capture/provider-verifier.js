import { COMPLETENESS } from './result-contract.js';
import { computeRoleCounts, CHECK_STATUS, REASON_CODES } from '../../adapters/chatgpt/completeness.js';

/**
 * Verifies Claude API or DOM captures using the same COMPLETE / PARTIAL / UNKNOWN
 * check model as ChatGPT.
 */
export function verifyClaudeCapture({
  messages = [],
  rawMessages = [],
  paginationEnd = undefined,
  reachedTop = undefined,
  hasLoadMore = false,
  method = 'API'
} = {}) {
  const source = rawMessages.length > 0 ? rawMessages : messages;
  const roleCounts = computeRoleCounts(rawMessages, messages);
  const checks = [];

  // Pagination / top check
  if (method === 'API') {
    if (paginationEnd === true) {
      checks.push({ id: 'PAGINATION_END', status: CHECK_STATUS.PASS, reasonCode: REASON_CODES.OK, detail: 'Full conversation tree returned from Claude API.' });
    } else if (paginationEnd === false) {
      checks.push({ id: 'PAGINATION_END', status: CHECK_STATUS.FAIL, reasonCode: REASON_CODES.PAGINATION_NOT_ENDED, detail: 'Claude API response indicates incomplete history.' });
    } else {
      checks.push({ id: 'PAGINATION_END', status: CHECK_STATUS.UNKNOWN, reasonCode: REASON_CODES.PAGINATION_UNKNOWN, detail: 'Claude endpoint did not report a pagination end flag.' });
    }
  } else {
    if (hasLoadMore) {
      checks.push({ id: 'TOP_REACHED', status: CHECK_STATUS.FAIL, reasonCode: REASON_CODES.HEAD_PARENT_UNLOADED, detail: 'Earlier messages remain behind a load-more control.' });
    } else if (reachedTop === true) {
      checks.push({ id: 'TOP_REACHED', status: CHECK_STATUS.PASS, reasonCode: REASON_CODES.OK, detail: 'Scroll reached top of Claude conversation without load-more controls.' });
    } else {
      checks.push({ id: 'TOP_REACHED', status: CHECK_STATUS.UNKNOWN, reasonCode: REASON_CODES.HEAD_UNKNOWN, detail: 'Could not prove top of Claude conversation in DOM mode.' });
    }
  }

  // Duplicates check (by uuid or id)
  const seenIds = new Set();
  let dupIndex = -1;
  for (let i = 0; i < source.length; i++) {
    const id = source[i]?.uuid || source[i]?.id;
    if (!id) continue;
    if (seenIds.has(id)) {
      dupIndex = i;
      break;
    }
    seenIds.add(id);
  }
  checks.push(dupIndex === -1
    ? { id: 'NO_DUPLICATES', status: CHECK_STATUS.PASS, reasonCode: REASON_CODES.OK, detail: 'All captured Claude message IDs are unique.' }
    : { id: 'NO_DUPLICATES', status: CHECK_STATUS.FAIL, reasonCode: REASON_CODES.DUPLICATE_IDS, firstDuplicateIndex: dupIndex, detail: `Duplicate message ID at index ${dupIndex}.` }
  );

  // Ordering check
  let lastTs = null;
  let tsCount = 0;
  let badOrderIdx = -1;
  for (let i = 0; i < source.length; i++) {
    const rawTs = source[i]?.created_at ?? source[i]?.timestamp;
    const ms = typeof rawTs === 'string' ? Date.parse(rawTs) : typeof rawTs === 'number' ? rawTs : NaN;
    if (!Number.isFinite(ms) || ms <= 0) continue;
    tsCount++;
    if (lastTs !== null && ms < lastTs) {
      badOrderIdx = i;
      break;
    }
    lastTs = ms;
  }
  checks.push(badOrderIdx !== -1
    ? { id: 'ORDER', status: CHECK_STATUS.FAIL, reasonCode: REASON_CODES.TIMESTAMP_DECREASING, firstDecreasingIndex: badOrderIdx, detail: `Timestamps went backward at index ${badOrderIdx}.` }
    : tsCount >= 2 || source.length <= 1
      ? { id: 'ORDER', status: CHECK_STATUS.PASS, reasonCode: REASON_CODES.OK, detail: 'Claude message timestamps are non-decreasing.' }
      : { id: 'ORDER', status: CHECK_STATUS.UNKNOWN, reasonCode: REASON_CODES.ORDER_UNKNOWN, detail: 'Insufficient timestamps to confirm ordering.' }
  );

  // Chain check (parent_message_uuid when present)
  let sawParent = false;
  let breakIdx = -1;
  for (let i = 1; i < source.length; i++) {
    const prevId = source[i - 1]?.uuid || source[i - 1]?.id;
    const parentId = source[i]?.parent_message_uuid ?? source[i]?.parent;
    if (parentId !== undefined && parentId !== null && parentId !== '00000000-0000-4000-8000-000000000000') {
      sawParent = true;
      if (prevId && parentId !== prevId) {
        breakIdx = i;
        break;
      }
    }
  }
  if (breakIdx !== -1) {
    checks.push({ id: 'CHAIN_INTEGRITY', status: CHECK_STATUS.FAIL, reasonCode: REASON_CODES.CHAIN_BROKEN, firstBreakIndex: breakIdx, detail: `Parent link broke at index ${breakIdx}.` });
  } else if (sawParent || source.length <= 1) {
    checks.push({ id: 'CHAIN_INTEGRITY', status: CHECK_STATUS.PASS, reasonCode: REASON_CODES.OK, detail: 'All parent_message_uuid links match the previous turn.' });
  } else {
    checks.push({ id: 'CHAIN_INTEGRITY', status: CHECK_STATUS.UNKNOWN, reasonCode: REASON_CODES.CHAIN_UNKNOWN, detail: 'No parent_message_uuid links present.' });
  }

  const firstFail = checks.find(c => c.status === CHECK_STATUS.FAIL);
  const firstUnknown = checks.find(c => c.status === CHECK_STATUS.UNKNOWN);
  const status = source.length === 0
    ? COMPLETENESS.PARTIAL
    : firstFail
      ? COMPLETENESS.PARTIAL
      : firstUnknown
        ? COMPLETENESS.UNKNOWN
        : COMPLETENESS.COMPLETE;

  return {
    status,
    reasonCode: source.length === 0 ? REASON_CODES.EMPTY_CAPTURE : firstFail?.reasonCode || firstUnknown?.reasonCode || REASON_CODES.OK,
    checks,
    stats: { totalMessages: source.length, roleCounts }
  };
}

/**
 * Verifies Gemini DOM/RPC captures: COMPLETE only if scroll reached the true top
 * with quiet-period proof (or beginning marker) and no load-more control remains.
 */
export function verifyGeminiCapture({
  messages = [],
  method = 'DOM',
  reachedTop = false,
  quietPeriodProven = false,
  hasLoadMore = false,
  beginningMarkerFound = false
} = {}) {
  const roleCounts = computeRoleCounts([], messages);
  const checks = [];

  if (messages.length === 0) {
    checks.push({ id: 'TOP_REACHED', status: CHECK_STATUS.FAIL, reasonCode: REASON_CODES.EMPTY_CAPTURE, detail: 'No Gemini messages captured.' });
    return {
      status: COMPLETENESS.PARTIAL,
      reasonCode: REASON_CODES.EMPTY_CAPTURE,
      checks,
      stats: { totalMessages: 0, roleCounts }
    };
  }

  if (hasLoadMore) {
    checks.push({ id: 'TOP_REACHED', status: CHECK_STATUS.FAIL, reasonCode: REASON_CODES.HEAD_PARENT_UNLOADED, detail: 'Load-more control is still present at the top of the thread.' });
  } else if (reachedTop && (quietPeriodProven || beginningMarkerFound)) {
    checks.push({ id: 'TOP_REACHED', status: CHECK_STATUS.PASS, reasonCode: REASON_CODES.OK, detail: beginningMarkerFound ? 'Scroll reached confirmed start of conversation.' : 'Scroll reached top and quiet period completed with no new turns.' });
  } else {
    checks.push({ id: 'TOP_REACHED', status: CHECK_STATUS.UNKNOWN, reasonCode: REASON_CODES.HEAD_UNKNOWN, detail: 'Top of conversation or quiet-period proof was not confirmed.' });
  }

  const seenIds = new Set();
  let dupIndex = -1;
  for (let i = 0; i < messages.length; i++) {
    const id = messages[i]?.id;
    if (!id) continue;
    if (seenIds.has(id)) {
      dupIndex = i;
      break;
    }
    seenIds.add(id);
  }
  checks.push(dupIndex === -1
    ? { id: 'NO_DUPLICATES', status: CHECK_STATUS.PASS, reasonCode: REASON_CODES.OK, detail: 'All captured Gemini message IDs are unique.' }
    : { id: 'NO_DUPLICATES', status: CHECK_STATUS.FAIL, reasonCode: REASON_CODES.DUPLICATE_IDS, firstDuplicateIndex: dupIndex, detail: `Duplicate message ID at index ${dupIndex}.` }
  );

  checks.push({
    id: 'SOURCE_MODE',
    status: method === 'RPC' ? CHECK_STATUS.UNKNOWN : CHECK_STATUS.PASS,
    reasonCode: method === 'RPC' ? REASON_CODES.PAGINATION_UNKNOWN : REASON_CODES.OK,
    detail: method === 'RPC' ? 'Captured via experimental Gemini RPC without pagination proof.' : 'Captured via DOM scroll inspection.'
  });

  const firstFail = checks.find(c => c.status === CHECK_STATUS.FAIL);
  const firstUnknown = checks.find(c => c.status === CHECK_STATUS.UNKNOWN);
  const status = firstFail
    ? COMPLETENESS.PARTIAL
    : firstUnknown
      ? COMPLETENESS.UNKNOWN
      : COMPLETENESS.COMPLETE;

  return {
    status,
    reasonCode: firstFail?.reasonCode || firstUnknown?.reasonCode || REASON_CODES.OK,
    checks,
    stats: { totalMessages: messages.length, roleCounts }
  };
}
