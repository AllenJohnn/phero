import { triggerMarkdownDownloads } from '../shared/file-attach.js';

async function sendToBg(message) {
  if (typeof globalThis.chrome?.runtime?.sendMessage !== 'function') {
    throw new Error('Extension runtime unavailable');
  }
  return globalThis.chrome.runtime.sendMessage(message);
}

export async function prepareHandoffPreviewViaBg(extraction, destinationProvider, options = {}) {
  const res = await sendToBg({
    type: 'PHERO_PREPARE_PREVIEW',
    payload: { extraction, destinationProvider, options }
  });
  if (res?.success && res.preview) return res.preview;
  throw new Error(res?.error || 'Failed to plan handoff preview');
}

export async function launchPreparedHandoffViaBg({
  extraction,
  sourceProvider,
  destinationProvider,
  deliveryMode,
  partSizeBytes,
  largeChatStrategy = 'all',
  recentMessagesCount,
  excludeOldestCount = 0,
  signal
}) {
  if (signal?.aborted) {
    const err = new Error('Handoff aborted');
    err.name = 'AbortError';
    throw err;
  }
  const res = await sendToBg({
    type: 'PHERO_LAUNCH_HANDOFF',
    payload: {
      extraction,
      sourceProvider,
      destinationProvider,
      deliveryMode,
      partSizeBytes,
      largeChatStrategy,
      recentMessagesCount,
      excludeOldestCount
    }
  });
  if (res && typeof res === 'object') return res;
  throw new Error('Failed to start handoff');
}

export async function downloadConversationAsMarkdownViaBg(doc, extraction, partSizeBytes) {
  const res = await sendToBg({
    type: 'PHERO_RENDER_MARKDOWN',
    payload: { extraction, partSizeBytes }
  });
  if (!res?.success || !Array.isArray(res.parts)) {
    throw new Error(res?.error || 'Failed to render markdown export');
  }
  triggerMarkdownDownloads(doc, res.parts);
  return res.parts.map(p => p.filename);
}

export function downloadConversationAsJsonLocal(doc, extraction) {
  const Win = doc.defaultView || globalThis;
  const jsonStr = JSON.stringify(extraction.conversation, null, 2);
  const blob = new (Win.Blob || globalThis.Blob)([jsonStr], { type: 'application/json' });
  const url = (Win.URL || globalThis.URL).createObjectURL(blob);
  const safeTitle = String(extraction.conversation?.title || 'conversation')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60) || 'conversation';
  const stamp = new Date().toISOString().slice(0, 10);
  const jsonName = `${safeTitle}-${stamp}.json`;
  const a = doc.createElement('a');
  a.setAttribute('href', url);
  a.setAttribute('download', jsonName);
  doc.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => (Win.URL || globalThis.URL).revokeObjectURL?.(url), 1000);
  return jsonName;
}
