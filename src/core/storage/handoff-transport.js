import { HANDOFF_CHUNK_CHARS } from './handoff-idb.js';

export const MAX_SINGLE_IPC_BYTES = 1024 * 1024; // 1 MB safety cap (well under Chrome's 64 MiB IPC ceiling)

function utf8ByteLength(str) {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(str).byteLength;
  }
  return str.length;
}

function splitTextIntoSafeChunks(text, chunkChars) {
  const chunks = [];
  for (let offset = 0; offset < text.length; offset += chunkChars) {
    let slice = text.slice(offset, Math.min(offset + chunkChars, text.length));
    // Guard multi-byte UTF-8 payloads against exceeding MAX_SINGLE_IPC_BYTES
    if (utf8ByteLength(slice) > MAX_SINGLE_IPC_BYTES && slice.length > 1) {
      const half = Math.floor(slice.length / 2);
      chunks.push(...splitTextIntoSafeChunks(slice.slice(0, half), half));
      chunks.push(...splitTextIntoSafeChunks(slice.slice(half), slice.length - half));
    } else {
      chunks.push(slice);
    }
  }
  return chunks;
}

/**
 * Uploads markdown parts (either an array or a lazy streaming generator) to the
 * background IndexedDB store in <= 512 KB chunks, then initiates handoff with
 * lightweight metadata only.
 */
export async function sendChunkedHandoff({
  handoffId,
  sourceProvider,
  destinationProvider,
  deliveryMode = 'file',
  markdownParts = [],
  markdownPartStream = null,
  totalPartsHint,
  shortPrompt = '',
  inlinePrompt = '',
  isCompletenessVerified = true,
  completeness = null,
  totalMessagesExtracted = 0,
  expiresAt = Date.now() + 5 * 60 * 1000,
  sendMessageFn = (msg) => chrome.runtime.sendMessage(msg),
  chunkChars = HANDOFF_CHUNK_CHARS,
  signal = null
}) {
  const filenames = [];
  let totalBytes = 0;
  let partIdxCounter = 0;
  const iterable = markdownPartStream || markdownParts || [];
  const fallbackTotalParts = totalPartsHint ?? (Array.isArray(markdownParts) ? markdownParts.length : 1);

  for (const part of iterable) {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    const text = String(part.content || '');
    const partIndex = part.partIndex ?? partIdxCounter + 1;
    const totalParts = part.totalParts ?? fallbackTotalParts;
    partIdxCounter++;
    filenames.push(part.filename);
    totalBytes += part.byteLength ?? (typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(text).byteLength : text.length);

    if (text.length === 0) {
      const res = await sendMessageFn({
        type: 'PHERO_PUT_HANDOFF_CHUNK',
        handoffId,
        partIndex,
        totalParts,
        filename: part.filename,
        chunk: '',
        done: true,
        expiresAt
      });
      if (res && res.success === false) {
        const err = new Error(res.error || 'Failed to store handoff markdown');
        err.quotaExceeded = Boolean(res.quotaExceeded);
        throw err;
      }
      continue;
    }

    const chunks = splitTextIntoSafeChunks(text, chunkChars);
    for (let cIdx = 0; cIdx < chunks.length; cIdx++) {
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      const chunk = chunks[cIdx];
      const done = cIdx === chunks.length - 1;
      const res = await sendMessageFn({
        type: 'PHERO_PUT_HANDOFF_CHUNK',
        handoffId,
        partIndex,
        totalParts,
        filename: part.filename,
        chunk,
        done,
        expiresAt
      });
      if (res && res.success === false) {
        const err = new Error(res.error || 'Failed to store handoff markdown');
        err.quotaExceeded = Boolean(res.quotaExceeded);
        throw err;
      }
    }
  }

  const metadataPayload = {
    handoffId,
    sourceProvider,
    destinationProvider,
    deliveryMode,
    partCount: filenames.length,
    filenames,
    totalBytes,
    shortPrompt,
    continuationPrompt: deliveryMode === 'text' ? inlinePrompt : shortPrompt,
    createdAt: Date.now(),
    expiresAt,
    status: 'opening_destination',
    isCompletenessVerified,
    completeness: completeness || (isCompletenessVerified ? 'COMPLETE' : 'PARTIAL'),
    totalMessagesExtracted,
    hasIdbMarkdown: filenames.length > 0
  };

  return sendMessageFn({
    type: 'PHERO_START_HANDOFF',
    sourceProvider,
    destinationProvider,
    payload: metadataPayload
  });
}

export const HANDOFF_FETCH_TIMEOUT_MS = 30000;

/**
 * Fetches markdown parts for a pending handoff from background IndexedDB in chunks.
 */
export async function fetchChunkedMarkdownParts(handoff, sendMessageFn = (msg) => chrome.runtime.sendMessage(msg), options = {}) {
  const partCount = handoff?.partCount || 0;
  if (partCount <= 0) return [];
  const signal = options.signal || null;
  const timeoutMs = options.timeoutMs ?? HANDOFF_FETCH_TIMEOUT_MS;
  const deadline = timeoutMs > 0 ? Date.now() + timeoutMs : Infinity;

  const sendWithDeadline = (msg) => {
    if (signal?.aborted) {
      return Promise.reject(new DOMException('Aborted', 'AbortError'));
    }
    const remaining = deadline === Infinity ? 0 : deadline - Date.now();
    if (deadline !== Infinity && remaining <= 0) {
      const err = new Error('Timed out fetching handoff markdown chunks');
      err.name = 'TimeoutError';
      return Promise.reject(err);
    }
    return new Promise((resolve, reject) => {
      let settled = false;
      let timer = null;
      const onAbort = () => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        reject(new DOMException('Aborted', 'AbortError'));
      };
      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true });
      }
      if (deadline !== Infinity) {
        timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          signal?.removeEventListener?.('abort', onAbort);
          const err = new Error('Timed out fetching handoff markdown chunks');
          err.name = 'TimeoutError';
          reject(err);
        }, remaining);
      }
      Promise.resolve()
        .then(() => sendMessageFn(msg))
        .then(
          (val) => {
            if (settled) return;
            settled = true;
            if (timer) clearTimeout(timer);
            signal?.removeEventListener?.('abort', onAbort);
            resolve(val);
          },
          (err) => {
            if (settled) return;
            settled = true;
            if (timer) clearTimeout(timer);
            signal?.removeEventListener?.('abort', onAbort);
            reject(err);
          }
        );
    });
  };

  const parts = [];
  for (let partIndex = 1; partIndex <= partCount; partIndex++) {
    let offset = 0;
    let content = '';
    let filename = handoff?.filenames?.[partIndex - 1] || `part-${partIndex}.md`;

    while (true) {
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      const res = await sendWithDeadline({
        type: 'PHERO_GET_HANDOFF_CHUNK',
        handoffId: handoff.handoffId,
        destinationProvider: handoff.destinationProvider,
        partIndex,
        offset
      });
      if (!res || !res.success || !res.chunkData) {
        throw new Error(res?.error || 'Failed to retrieve handoff markdown chunk');
      }
      const data = res.chunkData;
      filename = data.filename || filename;
      content += data.chunk || '';
      if (data.partDone) break;
      offset = data.nextOffset;
    }

    parts.push({
      partIndex,
      totalParts: partCount,
      filename,
      content,
      byteLength: typeof TextEncoder !== 'undefined'
        ? new TextEncoder().encode(content).byteLength
        : content.length
    });
  }

  return parts;
}
