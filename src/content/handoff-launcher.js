import {
  renderConversationToMarkdown,
  splitMarkdown,
  planConversationMarkdownParts,
  streamConversationMarkdownParts,
  buildMarkdownFilename,
  DEFAULT_MARKDOWN_PART_BYTES
} from '../core/context/markdown-renderer.js';
import {
  buildContinuationPrompt,
  buildFileAttachmentPrompt,
  INLINE_TEXT_FALLBACK_THRESHOLD_CHARS,
  canUseInlineFallback
} from '../core/context/prompt-builder.js';
import {
  buildOutlinedConversation,
  DEFAULT_OUTLINE_RECENT_MESSAGES
} from '../core/context/outline-builder.js';
import { sendChunkedHandoff } from '../core/storage/handoff-transport.js';
import {
  getSettings,
  DEFAULT_LARGE_CHAT_BYTES,
  DEFAULT_LARGE_CHAT_MAX_PARTS
} from '../core/storage/settings.js';
import { triggerMarkdownDownloads } from '../shared/file-attach.js';

export function resolveEffectiveDeliveryMode(renderedMdLength, requestedMode = 'auto') {
  if (requestedMode === 'file') return 'file';
  if (requestedMode === 'text') {
    return canUseInlineFallback(renderedMdLength) ? 'text' : 'file';
  }
  return renderedMdLength >= INLINE_TEXT_FALLBACK_THRESHOLD_CHARS ? 'file' : 'file';
}

/**
 * Lightweight preview planner that avoids holding duplicate 40 MB strings in memory.
 */
export function prepareHandoffPreview(extraction, destinationProvider, options = {}) {
  const conversation = extraction.conversation;
  const partSizeBytes = options.partSizeBytes || DEFAULT_MARKDOWN_PART_BYTES;
  const completeness = extraction.completeness || (extraction.isComplete ? 'COMPLETE' : 'PARTIAL');
  const date = options.date || new Date();
  const plan = planConversationMarkdownParts(conversation, partSizeBytes, {
    title: conversation.title,
    date,
    completeness
  });

  const canInlineText = canUseInlineFallback(plan.estimatedChars);
  const deliveryMode = resolveEffectiveDeliveryMode(plan.estimatedChars, options.deliveryMode || 'auto');
  const thresholdBytes = options.largeChatThresholdBytes || DEFAULT_LARGE_CHAT_BYTES;
  const maxParts = options.largeChatMaxParts || DEFAULT_LARGE_CHAT_MAX_PARTS;
  const isVeryLarge = plan.totalBytes > thresholdBytes || plan.totalParts > maxParts;
  const totalMessages = conversation.messages?.length || 0;
  const recentMessagesCount = Math.min(
    options.largeChatRecentCount || DEFAULT_OUTLINE_RECENT_MESSAGES,
    Math.max(1, totalMessages - 1)
  );

  const shortPrompt = buildFileAttachmentPrompt(conversation, {
    filenames: plan.filenames,
    destinationProvider,
    completeness,
    isComplete: extraction.isComplete
  });
  const inlinePrompt = canInlineText
    ? buildContinuationPrompt(conversation, {
        destinationProvider,
        completeness,
        isComplete: extraction.isComplete
      })
    : shortPrompt;

  return {
    deliveryMode,
    filenames: plan.filenames,
    partCount: plan.totalParts,
    shortPrompt,
    inlinePrompt,
    totalBytes: plan.totalBytes,
    estimatedChars: plan.estimatedChars,
    canInlineText,
    isVeryLarge,
    largeChatThresholdBytes: thresholdBytes,
    largeChatMaxParts: maxParts,
    recentMessagesCount
  };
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
  largeChatStrategy = 'all',
  recentMessagesCount,
  excludeOldestCount = 0,
  sendMessageFn,
  artifacts: prebuiltArtifacts,
  signal
}) {
  const settings = await getSettings().catch(() => ({}));
  const resolvedPartBytes = partSizeBytes || settings.partSizeBytes || DEFAULT_MARKDOWN_PART_BYTES;
  const completeness = extraction.completeness || (extraction.isComplete ? 'COMPLETE' : 'PARTIAL');

  let targetConversation = extraction.conversation;
  const trimmedOldest = Math.max(0, Math.floor(Number(excludeOldestCount) || 0));
  if (trimmedOldest > 0 && Array.isArray(targetConversation.messages) && trimmedOldest < targetConversation.messages.length) {
    targetConversation = {
      ...targetConversation,
      messages: targetConversation.messages.slice(trimmedOldest),
      metadata: {
        ...(targetConversation.metadata || {}),
        excludedOldestMessages: trimmedOldest
      }
    };
  }
  if (largeChatStrategy === 'outline') {
    const recentCount = recentMessagesCount || settings.largeChatRecentCount || DEFAULT_OUTLINE_RECENT_MESSAGES;
    targetConversation = buildOutlinedConversation(targetConversation, recentCount);
  }

  const targetExtraction = targetConversation === extraction.conversation
    ? extraction
    : { ...extraction, conversation: targetConversation };

  const preview = prebuiltArtifacts && largeChatStrategy !== 'outline'
    ? {
        deliveryMode: prebuiltArtifacts.deliveryMode,
        filenames: prebuiltArtifacts.filenames,
        partCount: prebuiltArtifacts.parts.length,
        shortPrompt: prebuiltArtifacts.shortPrompt,
        inlinePrompt: prebuiltArtifacts.inlinePrompt,
        totalBytes: prebuiltArtifacts.totalBytes
      }
    : prepareHandoffPreview(targetExtraction, destinationProvider, {
        deliveryMode: deliveryMode || settings.defaultDeliveryMode || 'auto',
        partSizeBytes: resolvedPartBytes,
        largeChatThresholdBytes: settings.largeChatThresholdBytes,
        largeChatMaxParts: settings.largeChatMaxParts,
        largeChatRecentCount: settings.largeChatRecentCount
      });

  const handoffId = `handoff_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
  const useFile = preview.deliveryMode === 'file';
  const date = new Date();

  const markdownPartStream = useFile
    ? (prebuiltArtifacts && largeChatStrategy !== 'outline'
        ? prebuiltArtifacts.parts
        : streamConversationMarkdownParts(targetConversation, resolvedPartBytes, {
            title: targetConversation.title,
            date,
            completeness,
            roleCounts: extraction.roleCounts,
            method: extraction.method,
            alternateVersionsCount: extraction.alternateVersionsCount
          }))
    : [];

  const response = await sendChunkedHandoff({
    handoffId,
    sourceProvider,
    destinationProvider,
    deliveryMode: preview.deliveryMode,
    markdownPartStream,
    totalPartsHint: preview.partCount,
    shortPrompt: preview.shortPrompt,
    inlinePrompt: preview.inlinePrompt,
    isCompletenessVerified: extraction.isComplete,
    completeness,
    totalMessagesExtracted: extraction.totalTurnsDetected ?? extraction.conversation.messages.length,
    sendMessageFn,
    signal
  });

  return {
    ...response,
    handoffId,
    deliveryMode: preview.deliveryMode,
    filenames: preview.filenames,
    totalBytes: preview.totalBytes,
    isComplete: extraction.isComplete,
    completeness: extraction.completeness,
    warning: extraction.warning,
    warnings: extraction.warnings,
    stats: extraction.stats
  };
}

export function downloadConversationAsMarkdown(doc, extraction, partSizeBytes = DEFAULT_MARKDOWN_PART_BYTES) {
  const completeness = extraction.completeness || (extraction.isComplete ? 'COMPLETE' : 'PARTIAL');
  const parts = Array.from(
    streamConversationMarkdownParts(extraction.conversation, partSizeBytes, {
      title: extraction.conversation.title,
      date: new Date(),
      completeness
    })
  );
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
