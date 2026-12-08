import {
  renderConversationToMarkdown,
  splitMarkdown,
  buildMarkdownFilename,
  DEFAULT_MARKDOWN_PART_BYTES
} from '../core/context/markdown-renderer.js';
import {
  buildContinuationPrompt,
  buildFileAttachmentPrompt,
  INLINE_TEXT_FALLBACK_THRESHOLD_CHARS,
  canUseInlineFallback
} from '../core/context/prompt-builder.js';
import { sendChunkedHandoff } from '../core/storage/handoff-transport.js';
import { getSettings } from '../core/storage/settings.js';
import { triggerMarkdownDownloads } from '../shared/file-attach.js';

export function resolveEffectiveDeliveryMode(renderedMdLength, requestedMode = 'auto') {
  if (requestedMode === 'file') return 'file';
  if (requestedMode === 'text') {
    return canUseInlineFallback(renderedMdLength) ? 'text' : 'file';
  }
  // 'auto': attach as .md file for large chats (>= 60k chars); default to file or text for small
  return renderedMdLength >= INLINE_TEXT_FALLBACK_THRESHOLD_CHARS ? 'file' : 'file';
}

export function prepareHandoffArtifacts(extraction, destinationProvider, options = {}) {
  const conversation = extraction.conversation;
  const partSizeBytes = options.partSizeBytes || DEFAULT_MARKDOWN_PART_BYTES;
  const renderedMd = renderConversationToMarkdown(conversation, {
    completeness: extraction.completeness || (extraction.isComplete ? 'COMPLETE' : 'PARTIAL')
  });
  const deliveryMode = resolveEffectiveDeliveryMode(renderedMd.length, options.deliveryMode || 'auto');
  const date = options.date || new Date();
  const parts = splitMarkdown(renderedMd, partSizeBytes, {
    title: conversation.title,
    date
  });
  const filenames = parts.map(p => p.filename);
  const shortPrompt = buildFileAttachmentPrompt(conversation, { filenames });
  const inlinePrompt = canUseInlineFallback(renderedMd.length)
    ? buildContinuationPrompt(conversation, { destinationProvider })
    : shortPrompt;
  const totalBytes = parts.reduce((sum, p) => sum + (p.byteLength || p.content.length), 0);

  return {
    renderedMd,
    deliveryMode,
    parts,
    filenames,
    shortPrompt,
    inlinePrompt,
    totalBytes,
    estimatedChars: renderedMd.length,
    canInlineText: canUseInlineFallback(renderedMd.length)
  };
}

export async function launchPreparedHandoff({
  extraction,
  sourceProvider,
  destinationProvider,
  deliveryMode,
  partSizeBytes,
  sendMessageFn
}) {
  const settings = await getSettings().catch(() => ({}));
  const artifacts = prepareHandoffArtifacts(extraction, destinationProvider, {
    deliveryMode: deliveryMode || settings.defaultDeliveryMode || 'auto',
    partSizeBytes: partSizeBytes || settings.partSizeBytes || DEFAULT_MARKDOWN_PART_BYTES
  });

  const handoffId = `handoff_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
  const useFile = artifacts.deliveryMode === 'file';

  const response = await sendChunkedHandoff({
    handoffId,
    sourceProvider,
    destinationProvider,
    deliveryMode: artifacts.deliveryMode,
    markdownParts: useFile ? artifacts.parts : [],
    shortPrompt: artifacts.shortPrompt,
    inlinePrompt: artifacts.inlinePrompt,
    isCompletenessVerified: extraction.isComplete,
    totalMessagesExtracted: extraction.totalTurnsDetected ?? extraction.conversation.messages.length,
    sendMessageFn
  });

  return {
    ...response,
    handoffId,
    deliveryMode: artifacts.deliveryMode,
    filenames: artifacts.filenames,
    totalBytes: artifacts.totalBytes,
    isComplete: extraction.isComplete,
    completeness: extraction.completeness,
    warning: extraction.warning,
    warnings: extraction.warnings,
    stats: extraction.stats
  };
}

export function downloadConversationAsMarkdown(doc, extraction, partSizeBytes = DEFAULT_MARKDOWN_PART_BYTES) {
  const renderedMd = renderConversationToMarkdown(extraction.conversation, {
    completeness: extraction.completeness || (extraction.isComplete ? 'COMPLETE' : 'PARTIAL')
  });
  const parts = splitMarkdown(renderedMd, partSizeBytes, {
    title: extraction.conversation.title,
    date: new Date()
  });
  triggerMarkdownDownloads(doc, parts);
  return parts.map(p => p.filename);
}

export function downloadConversationAsJson(doc, extraction) {
  const Win = doc.defaultView || globalThis;
  const jsonStr = JSON.stringify(extraction.conversation, null, 2);
  const blob = new (Win.Blob || globalThis.Blob)([jsonStr], { type: 'application/json' });
  const url = (Win.URL || globalThis.URL).createObjectURL(blob);
  const mdName = buildMarkdownFilename(extraction.conversation.title, new Date(), 1, 1);
  const jsonName = mdName.replace(/\.md$/, '.json');
  const a = doc.createElement('a');
  a.setAttribute('href', url);
  a.setAttribute('download', jsonName);
  doc.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => (Win.URL || globalThis.URL).revokeObjectURL?.(url), 1000);
  return jsonName;
}
