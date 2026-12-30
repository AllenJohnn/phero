/**
 * Generates privacy-safe SHA-256 verification reports for ChatGPT captures.
 * Never includes raw message IDs, auth tokens, or message text.
 */

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
]);

const SHARED_TEXT_ENCODER = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
const SHA256_W = new Uint32Array(64);

function sha256SyncBytes(str) {
  const input = String(str);
  const bytes = SHARED_TEXT_ENCODER
    ? SHARED_TEXT_ENCODER.encode(input)
    : Uint8Array.from(input, c => c.charCodeAt(0) & 0xff);

  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;

  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = SHA256_W;
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3);
      const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0; let b = h1; let c = h2; let d = h3;
    let e = h4; let f = h5; let g = h6; let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g; g = f; f = e; e = (d + temp1) >>> 0;
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map(n => n.toString(16).padStart(8, '0'))
    .join('');
}

export function sha256HexSync(value) {
  return sha256SyncBytes(value);
}

export async function sha256Hex(value) {
  const input = String(value);
  if (typeof globalThis.crypto?.subtle?.digest === 'function' && typeof TextEncoder !== 'undefined') {
    try {
      const encoded = new TextEncoder().encode(input);
      const buf = await globalThis.crypto.subtle.digest('SHA-256', encoded);
      return Array.from(new Uint8Array(buf))
        .map(b => b.toString(16).padStart(2, '0'))
        .join('');
    } catch {
      return sha256SyncBytes(input);
    }
  }
  return sha256SyncBytes(input);
}

export function buildVerificationReport({
  verification,
  messages = [],
  rawMessages = [],
  roleCounts = null,
  pageCount = 0,
  pageSizes = [],
  elapsedMs = 0,
  endpointVariant = 'unknown',
  branch = 'active',
  alternateVersionsCount = 0,
  methodRanges = [],
  method = 'API',
  pheroVersion = '0.8.1',
  apiStopInfo = null,
  crossCheck = null,
  v2PayloadKeys = null,
  verificationLevel = null,
  pageLog = null,
  stage = null,
  dropLedger = null,
  contentTypesSeen = null,
  trace = []
} = {}) {
  const idSource = Array.isArray(rawMessages) && rawMessages.length > 0 ? rawMessages : messages;
  const messageIdHashes = idSource
    .map(m => m?.id)
    .filter(id => id !== undefined && id !== null && String(id).length > 0)
    .map(id => sha256HexSync(String(id)));

  const resolvedRoleCounts = roleCounts || verification?.stats?.roleCounts || {
    user: 0,
    assistant: 0,
    system: 0,
    tool: 0,
    hidden: 0,
    other: 0,
    visibleTurns: messages.filter(m => m?.role === 'user' || m?.role === 'assistant').length,
    totalRaw: idSource.length
  };
  const visibleTurns = resolvedRoleCounts.visibleTurns ?? ((resolvedRoleCounts.user ?? 0) + (resolvedRoleCounts.assistant ?? 0));
  const hasRenderedMessages = Array.isArray(messages) && messages.length > 0;
  const unifiedShown = hasRenderedMessages
    ? messages.length
    : (resolvedRoleCounts.shownTurns ?? visibleTurns);
  const unifiedRoleCounts = {
    ...resolvedRoleCounts,
    shownTurns: unifiedShown,
    visibleTurns: unifiedShown
  };

  return {
    reportVersion: 1,
    pheroVersion,
    generatedAt: new Date().toISOString(),
    status: verification?.status || 'UNKNOWN',
    reasonCode: verification?.reasonCode || 'UNKNOWN',
    method,
    endpointVariant,
    branch,
    alternateVersionsCount,
    checks: (verification?.checks || []).map(c => ({
      id: c.id,
      status: c.status,
      reasonCode: c.reasonCode,
      ...(c.firstBreakIndex !== undefined ? { firstBreakIndex: c.firstBreakIndex } : {}),
      ...(c.firstDuplicateIndex !== undefined ? { firstDuplicateIndex: c.firstDuplicateIndex } : {}),
      ...(c.firstDecreasingIndex !== undefined ? { firstDecreasingIndex: c.firstDecreasingIndex } : {}),
      ...(c.maxDropSeconds !== undefined ? { maxDropSeconds: c.maxDropSeconds } : {}),
      ...(Array.isArray(c.anomalies) && c.anomalies.length > 0 ? { anomalies: c.anomalies } : {}),
      ...(c.technicalDetail ? { technicalDetail: c.technicalDetail } : {}),
      detail: c.detail
    })),
    roleCounts: unifiedRoleCounts,
    shownMessages: unifiedShown,
    visibleMessages: unifiedShown,
    messageCount: unifiedShown,
    totalRaw: resolvedRoleCounts.totalRaw ?? idSource.length,
    renderedInMarkdown: unifiedShown,
    totalMessages: messageIdHashes.length,
    pageCount,
    pageSizes,
    elapsedMs,
    methodRanges,
    ...(verificationLevel ? { verificationLevel } : {}),
    ...(stage ? { stage } : {}),
    ...(dropLedger ? { dropLedger } : {}),
    ...(Array.isArray(contentTypesSeen) ? { contentTypesSeen } : {}),
    ...(Array.isArray(pageLog) ? { pageLog } : {}),
    ...(crossCheck ? { crossCheck } : {}),
    ...(v2PayloadKeys ? { v2PayloadKeys } : {}),
    ...(apiStopInfo ? { apiStopInfo } : {}),
    ...(Array.isArray(trace) && trace.length > 0 ? { trace } : {}),
    firstMessageIdHash: messageIdHashes[0] || null,
    lastMessageIdHash: messageIdHashes[messageIdHashes.length - 1] || null,
    messageIdHashes
  };
}
