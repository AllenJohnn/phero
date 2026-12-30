import { CHATGPT_API_ENDPOINTS } from './api-constants.js';
import { fetchWithRetry } from './api-backoff.js';
import { parseLegacyMappingPayload } from './api-parsers.js';
import { verifyChatGPTCaptureAsync, buildChatGPTReportAsync } from '../../core/capture/verifier-client.js';
import { isVisibleUserOrAssistantMessage } from '../../core/capture/role-counts.js';
import { estimateByteLength } from './api-helpers.js';

async function sha256HexBrowser(value) {
  const input = String(value);
  if (typeof globalThis.crypto?.subtle?.digest === 'function' && typeof TextEncoder !== 'undefined') {
    const buf = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
    return Array.from(new Uint8Array(buf))
      .map(b => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Minimal deterministic fallback if WebCrypto is unavailable in a host environment.
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `fnv_${(h >>> 0).toString(16).padStart(8, '0')}`;
}

function isRootNodeId(id, mapping) {
  if (id === null) return true;
  if (typeof id === 'string' && (id === 'root' || id === 'client-created-root' || id.startsWith('client-created-root'))) {
    return true;
  }
  if (typeof id === 'string' && mapping?.[id] && !mapping[id].message && (mapping[id].parent === null || mapping[id].parent === 'root')) {
    return true;
  }
  return false;
}

export async function summarizeLegacyMapping(legacyData) {
  const mapping = legacyData?.mapping;
  const currentNode = legacyData?.current_node;
  if (!mapping || typeof mapping !== 'object' || !currentNode || !mapping[currentNode]) {
    return null;
  }

  let curr = currentNode;
  let totalNodes = 0;
  let visibleCount = 0;
  let firstVisibleId = null;
  let lastVisibleId = null;
  let reachesRoot = false;
  const visibleIdsNewestFirst = [];
  const allIds = new Set();
  const visited = new Set();

  // Walk leaf -> root once without copying message payloads.
  while (curr && mapping[curr] && !visited.has(curr)) {
    visited.add(curr);
    const node = mapping[curr];
    const msg = node?.message;
    if (msg) {
      totalNodes++;
      const msgId = msg.id || node.id;
      if (msgId) allIds.add(msgId);
      if (isVisibleUserOrAssistantMessage(msg)) {
        visibleCount++;
        const id = msg.id || node.id;
        if (lastVisibleId === null && id) lastVisibleId = id;
        if (id) {
          firstVisibleId = id;
          visibleIdsNewestFirst.push(id);
        }
      }
    }
    if (isRootNodeId(node.parent, mapping)) {
      reachesRoot = true;
      break;
    }
    curr = node.parent;
  }
  if (!reachesRoot && isRootNodeId(curr, mapping)) {
    reachesRoot = true;
  }

  const visibleIdsOldestFirst = visibleIdsNewestFirst.reverse();
  const visibleEntries = [];
  const visibleIdHashes = [];
  for (const id of visibleIdsOldestFirst) {
    visibleIdHashes.push(await sha256HexBrowser(id));
  }
  // Collect role metadata alongside ids for diffShownTurns
  const seenRoleCheck = new Set();
  let c2 = currentNode;
  const rawEntriesNewest = [];
  while (c2 && mapping[c2] && !seenRoleCheck.has(c2)) {
    seenRoleCheck.add(c2);
    const n2 = mapping[c2];
    const m2 = n2?.message;
    if (m2 && isVisibleUserOrAssistantMessage(m2)) {
      const id = m2.id || n2.id;
      if (id) rawEntriesNewest.push({ id, role: m2.author?.role ?? m2.role ?? 'unknown' });
    }
    if (isRootNodeId(n2.parent, mapping)) break;
    c2 = n2.parent;
  }
  visibleEntries.push(...rawEntriesNewest.reverse());

  return {
    totalNodes,
    visibleCount,
    reachesRoot,
    tailMatchesCurrent: Boolean(mapping[currentNode]),
    tailNodeId: mapping[currentNode]?.message?.id || currentNode,
    firstVisibleIdHash: visibleIdHashes[0] || (firstVisibleId ? await sha256HexBrowser(firstVisibleId) : null),
    lastVisibleIdHash: visibleIdHashes[visibleIdHashes.length - 1] || (lastVisibleId ? await sha256HexBrowser(lastVisibleId) : null),
    visibleIdHashes,
    visibleEntries,
    allIds
  };
}

export async function summarizeVisibleRawMessages(rawMessages = []) {
  let visibleCount = 0;
  let firstVisibleId = null;
  let lastVisibleId = null;
  const visibleIdHashes = [];
  const visibleEntries = [];
  const allIds = new Set();
  for (const msg of rawMessages) {
    if (msg?.id) allIds.add(msg.id);
    if (!isVisibleUserOrAssistantMessage(msg)) continue;
    visibleCount++;
    const id = msg.id;
    if (firstVisibleId === null && id) firstVisibleId = id;
    if (id) {
      lastVisibleId = id;
      visibleIdHashes.push(await sha256HexBrowser(id));
      visibleEntries.push({ id, role: msg.author?.role ?? msg.role ?? 'unknown' });
    }
  }
  return {
    visibleCount,
    firstVisibleIdHash: visibleIdHashes[0] || (firstVisibleId ? await sha256HexBrowser(firstVisibleId) : null),
    lastVisibleIdHash: visibleIdHashes[visibleIdHashes.length - 1] || (lastVisibleId ? await sha256HexBrowser(lastVisibleId) : null),
    visibleIdHashes,
    visibleEntries,
    allIds
  };
}

export function orderedHashesEqual(a = [], b = []) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export const DEFAULT_DEEP_VERIFY_TIMEOUT_MS = 15000;

export async function diffShownTurns(v2Entries = [], legacyEntries = []) {
  const v2Map = new Map();
  for (const e of v2Entries) v2Map.set(e.id, e.role);
  const legacyMap = new Map();
  for (const e of legacyEntries) legacyMap.set(e.id, e.role);

  const onlyInV2 = [];
  for (const [id, role] of v2Map.entries()) {
    if (!legacyMap.has(id)) {
      onlyInV2.push({ idHashPrefix: (await sha256HexBrowser(id)).slice(0, 12), role });
    }
  }
  const onlyInLegacy = [];
  for (const [id, role] of legacyMap.entries()) {
    if (!v2Map.has(id)) {
      onlyInLegacy.push({ idHashPrefix: (await sha256HexBrowser(id)).slice(0, 12), role });
    }
  }
  return { onlyInV2, onlyInLegacy };
}

export async function fetchLegacyForCrossCheck({
  origin,
  conversationId,
  fetchImpl = globalThis.fetch,
  makeAuthInit,
  signal,
  timeoutMs = DEFAULT_DEEP_VERIFY_TIMEOUT_MS
}) {
  const timeoutCtrl = new AbortController();
  const onExternalAbort = () => timeoutCtrl.abort();
  if (signal) {
    if (signal.aborted) return { available: false, reason: 'ABORTED' };
    signal.addEventListener('abort', onExternalAbort, { once: true });
  }
  let timer = null;
  try {
    const url = `${origin}${CHATGPT_API_ENDPOINTS.CONVERSATION_LEGACY(conversationId)}`;
    const init = {
      ...makeAuthInit(),
      signal: timeoutCtrl.signal
    };
    const res = await Promise.race([
      fetchImpl(url, init),
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          timeoutCtrl.abort();
          const err = new Error('STAGE_TIMEOUT:legacy_cross_check');
          err.name = 'TimeoutError';
          err.code = 'STAGE_TIMEOUT:legacy_cross_check';
          reject(err);
        }, timeoutMs);
      })
    ]);
    if (!res) {
      return { available: false, reason: 'NO_RESPONSE' };
    }
    if (res.status === 413) {
      return { available: false, reason: 'HTTP_413_LENGTH_EXCEEDED' };
    }
    if (res.status === 404 || res.status === 405) {
      return { available: false, reason: `HTTP_${res.status}` };
    }
    if (!res.ok) {
      return { available: false, reason: `HTTP_${res.status}` };
    }
    const data = await res.json();
    if (!data || typeof data !== 'object') {
      return { available: false, reason: 'MALFORMED_LEGACY_PAYLOAD' };
    }
    const errText = `${data.detail || ''} ${data.error || ''} ${data.code || ''}`;
    if (errText.includes('conversation_length_exceeds_limit')) {
      return { available: false, reason: 'CONVERSATION_LENGTH_EXCEEDS_LIMIT' };
    }
    if (!data.mapping || !data.current_node) {
      return { available: false, reason: 'MISSING_LEGACY_MAPPING' };
    }
    return { available: true, data };
  } catch (err) {
    if (signal?.aborted) return { available: false, reason: 'ABORTED' };
    if (err?.name === 'TimeoutError' || err?.code === 'STAGE_TIMEOUT:legacy_cross_check') {
      return { available: false, reason: 'STAGE_TIMEOUT:legacy_cross_check' };
    }
    if (err?.name === 'AbortError') return { available: false, reason: 'STAGE_TIMEOUT:legacy_cross_check' };
    return { available: false, reason: 'NETWORK_ERROR' };
  } finally {
    if (timer) clearTimeout(timer);
    signal?.removeEventListener('abort', onExternalAbort);
  }
}

export async function buildLegacyMappingResult({
  legacyData,
  conversationId,
  includeToolAndSystem = false,
  domTurnCount = null,
  maxPages,
  maxBytes,
  startTime,
  crossCheck = null
}) {
  const parsed = parseLegacyMappingPayload(legacyData, { includeToolAndSystem });
  const elapsedMs = Date.now() - startTime;
  const byteSize = estimateByteLength(legacyData);
  const verification = await verifyChatGPTCaptureAsync({
    rawChain: parsed.rawChain,
    rawMessages: parsed.rawMessages,
    messages: parsed.messages,
    roleCounts: parsed.roleCounts,
    knownRootNodeIds: parsed.knownRootNodeIds,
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
    method: 'API',
    dropLedger: parsed.dropLedger,
    contentTypesSeen: parsed.contentTypesSeen,
    crossCheck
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
    dropLedger: parsed.dropLedger,
    contentTypesSeen: parsed.contentTypesSeen,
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
