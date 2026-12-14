import { HANDOFF_CHUNK_CHARS } from './handoff-idb.js';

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

    for (let offset = 0; offset < text.length; offset += chunkChars) {
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      const end = Math.min(offset + chunkChars, text.length);
      const chunk = text.slice(offset, end);
      const done = end >= text.length;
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

/**
 * Fetches markdown parts for a pending handoff from background IndexedDB in chunks.
 */
export async function fetchChunkedMarkdownParts(handoff, sendMessageFn = (msg) => chrome.runtime.sendMessage(msg), options = {}) {
  const partCount = handoff?.partCount || 0;
  if (partCount <= 0) return [];
  const signal = options.signal || null;

  const parts = [];
  for (let partIndex = 1; partIndex <= partCount; partIndex++) {
    let offset = 0;
    let content = '';
    let filename = handoff?.filenames?.[partIndex - 1] || `part-${partIndex}.md`;

    while (true) {
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      const res = await sendMessageFn({
        type: 'PHERO_GET_HANDOFF_CHUNK',
        handoffId: handoff.handoffId,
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
