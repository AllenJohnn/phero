import { computeRoleCounts, isToolCallAssistantMessage } from '../../core/capture/role-counts.js';

/**
 * Splits fenced markdown blocks inside a text string into ordered text + code blocks.
 * Preserves surrounding text and handles fence lengths >= 3.
 */
export function splitMarkdownBlocks(text) {
  if (!text || typeof text !== 'string') return [];
  const blocks = [];
  const fenceRegex = /(`{3,})([^\n`]*)\n([\s\S]*?)\n?\1(?=\s|$)/g;
  let lastIndex = 0;
  let match;

  while ((match = fenceRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      const before = text.slice(lastIndex, match.index).trim();
      if (before) blocks.push({ type: 'text', text: before });
    }
    const language = (match[2] || '').trim();
    const code = (match[3] || '').trim();
    if (code) {
      blocks.push({ type: 'code', language, code });
    }
    lastIndex = fenceRegex.lastIndex;
  }

  if (lastIndex < text.length) {
    const rest = text.slice(lastIndex).trim();
    if (rest) blocks.push({ type: 'text', text: rest });
  }
  return blocks;
}

export function normalizeTimestamp(createTime) {
  if (typeof createTime !== 'number' || !Number.isFinite(createTime) || createTime <= 0) {
    return undefined;
  }
  // Always normalize timestamps to seconds (convert ms >= 1e12 to s)
  return createTime >= 1e12 ? Number((createTime / 1000).toFixed(3)) : createTime;
}

export function shouldIncludeRawMessage(msg, options = {}) {
  const { includeToolAndSystem = false } = options;
  if (!msg || !msg.author) return false;
  if (msg.metadata?.is_visually_hidden_from_conversation) return false;
  const authorRole = msg.author.role;
  if (authorRole === 'tool' || isToolCallAssistantMessage(msg)) return Boolean(includeToolAndSystem);
  if (authorRole === 'system') {
    if (includeToolAndSystem) return true;
    return Boolean(
      msg.metadata?.is_user_system_message ||
      msg.content?.content_type === 'user_editable_context'
    );
  }
  return true;
}

export function extractChatGPTMessageBlocks(msg) {
  const content = msg?.content;
  const blocks = [];
  const contentType = (typeof content?.content_type === 'string' && content.content_type.trim())
    ? content.content_type.trim()
    : 'text';
  const authorRole = msg?.author?.role || msg?.role || 'assistant';
  const isAssistant = authorRole === 'assistant';
  const isTool = authorRole === 'tool';
  const isGeneratedContext = Boolean(msg?.metadata?.dalle || contentType === 'image_gen' || contentType === 'dalle');

  if (Array.isArray(content?.parts)) {
    for (const part of content.parts) {
      if (typeof part === 'string') {
        blocks.push(...splitMarkdownBlocks(part));
      } else if (part && typeof part === 'object') {
        const partType = typeof part.content_type === 'string' ? part.content_type.trim() : '';
        if (partType === 'audio_asset_pointer' || partType === 'real_time_user_audio_video_asset_pointer') {
          blocks.push({ type: 'text', text: '[Audio attached]' });
        } else if (partType === 'video_asset_pointer') {
          blocks.push({ type: 'text', text: '[Video attached]' });
        } else if (partType === 'audio_transcription') {
          if (typeof part.text === 'string' && part.text.trim()) {
            blocks.push(...splitMarkdownBlocks(part.text));
          } else {
            blocks.push({ type: 'text', text: '[Audio transcript]' });
          }
        } else if (partType === 'image_asset_pointer' || part.asset_pointer) {
          const dallePrompt = part.metadata?.dalle?.prompt;
          const explicitAlt = part.alt || dallePrompt;
          const url = part.asset_pointer || part.url || '';
          const id = part.id || part.asset_pointer || undefined;
          const isGenerated = isAssistant || isGeneratedContext || Boolean(part.metadata?.dalle);
          if (explicitAlt) {
            if (isGenerated && !part.alt && dallePrompt) {
              blocks.push({
                type: 'image',
                url,
                alt: dallePrompt,
                placeholder: `[Generated image: ${dallePrompt}]`,
                ...(id ? { id } : {})
              });
            } else {
              blocks.push({ type: 'image', url, alt: explicitAlt, ...(id ? { id } : {}) });
            }
          } else if (isGenerated) {
            blocks.push({
              type: 'image',
              url,
              alt: 'Generated image',
              placeholder: '[Generated image]',
              ...(id ? { id } : {})
            });
          } else {
            blocks.push({
              type: 'image',
              url,
              alt: 'Image attached',
              placeholder: '[Image attached]',
              ...(id ? { id } : {})
            });
          }
        } else if (partType === 'file') {
          const name = part.name || part.filename;
          const id = part.id || part.file_id || undefined;
          if (name) {
            blocks.push({ type: 'file', name, ...(id ? { id } : {}) });
          } else {
            blocks.push({
              type: 'file',
              name: 'attachment',
              placeholder: '[File attached]',
              ...(id ? { id } : {})
            });
          }
        } else if (typeof part.text === 'string' && part.text.trim()) {
          blocks.push(...splitMarkdownBlocks(part.text));
        } else if (partType === 'tether_quote' || partType === 'tether_browsing_display' || partType === 'sonic_webpage') {
          const title = typeof part.title === 'string' && part.title.trim() ? part.title.trim() : '';
          blocks.push({ type: 'text', text: title ? `[Web browsing output: ${title}]` : '[Web browsing output]' });
        } else {
          blocks.push({ type: 'text', text: partType ? `[Non-text content: ${partType}]` : '[Non-text content]' });
        }
      }
    }
  }

  // Handle attachments on metadata if present and not already represented
  if (Array.isArray(msg?.metadata?.attachments)) {
    for (const att of msg.metadata.attachments) {
      if (!att || typeof att !== 'object') continue;
      const name = att.name || att.filename || '';
      const id = att.id || att.file_id || undefined;
      const mime = String(att.mime_type || att.mimeType || '');
      const alreadyHasFile = blocks.some(
        b => (b.type === 'file' || b.type === 'image') && ((name && b.name === name) || (id && b.id === id))
      );
      if (alreadyHasFile) continue;
      if (!name && /^image\//i.test(mime)) {
        blocks.push({
          type: 'image',
          url: '',
          alt: 'Image attached',
          placeholder: '[Image attached]',
          ...(id ? { id } : {})
        });
      } else if (name) {
        blocks.push({
          type: 'file',
          name,
          placeholder: `[File attached: ${name}]`,
          ...(id ? { id } : {})
        });
      } else {
        blocks.push({
          type: 'file',
          name: 'attachment',
          placeholder: '[File attached]',
          ...(id ? { id } : {})
        });
      }
    }
  }

  if (Array.isArray(content?.thoughts)) {
    const summaries = content.thoughts
      .map(t => (typeof t === 'string' ? t.trim() : (typeof t?.summary === 'string' ? t.summary.trim() : '')))
      .filter(Boolean);
    if (summaries.length > 0) {
      blocks.push({ type: 'text', text: `[Reasoning summary: ${summaries.join(' / ')}]` });
    } else if (contentType === 'thoughts' && blocks.length === 0) {
      blocks.push({ type: 'text', text: '[Reasoning summary]' });
    }
  }

  if (contentType === 'reasoning_recap' && typeof content?.content === 'string') {
    const recap = content.content.trim();
    blocks.push({ type: 'text', text: recap ? `[Reasoning summary: ${recap}]` : '[Reasoning summary]' });
  }

  if (typeof content?.text === 'string' && content.text.trim()) {
    if (contentType === 'code') {
      blocks.push({
        type: 'code',
        language: content.language || 'python',
        code: content.text.trim()
      });
    } else if (contentType === 'execution_output') {
      if (isTool) {
        blocks.push({
          type: 'text',
          text: `[Execution Output]\n${content.text.trim()}`
        });
      } else {
        const lineCount = content.text.trim().split(/\r?\n/).length;
        blocks.push({
          type: 'text',
          text: `[Code output omitted: ${lineCount} ${lineCount === 1 ? 'line' : 'lines'}]`
        });
      }
    } else {
      blocks.push(...splitMarkdownBlocks(content.text));
    }
  }

  // Fallback placeholders for non-text shown turns so none are silently dropped
  if (blocks.length === 0) {
    const docTitle = String(
      content?.title ||
      msg?.metadata?.canvas?.title ||
      msg?.metadata?.textdoc?.name ||
      msg?.metadata?.textdoc?.title ||
      msg?.metadata?.canmore?.title ||
      ''
    ).trim();
    if (contentType === 'thoughts' || contentType === 'reasoning_recap') {
      blocks.push({ type: 'text', text: '[Reasoning summary]' });
    } else if (
      contentType === 'canvas' ||
      contentType === 'textdoc' ||
      contentType === 'document' ||
      msg?.metadata?.canvas ||
      msg?.metadata?.textdoc ||
      msg?.metadata?.canmore
    ) {
      blocks.push({ type: 'text', text: docTitle ? `[Canvas document: ${docTitle}]` : '[Canvas document]' });
    } else if (contentType === 'code' || contentType === 'execution_output') {
      blocks.push({ type: 'text', text: '[Code output omitted]' });
    } else if (contentType === 'image_gen' || contentType === 'dalle' || msg?.metadata?.dalle) {
      blocks.push({ type: 'image', url: '', alt: 'Generated image', placeholder: '[Generated image]' });
    } else if (
      contentType === 'tether_browsing_display' ||
      contentType === 'tether_quote' ||
      contentType === 'sonic_webpage'
    ) {
      blocks.push({ type: 'text', text: '[Web browsing output]' });
    } else if (contentType === 'system_error') {
      blocks.push({ type: 'text', text: '[System error]' });
    } else if (contentType === 'computer_output') {
      blocks.push({ type: 'text', text: '[Computer output omitted]' });
    } else if (contentType === 'multimodal_text') {
      blocks.push({ type: 'text', text: '[Non-text content: multimodal_text]' });
    } else if (content && contentType !== 'text' && contentType !== 'user_editable_context') {
      blocks.push({ type: 'text', text: `[Non-text content: ${contentType}]` });
    }
  }

  return blocks;
}

function getRawContentTypeName(msg) {
  const ct = msg?.content?.content_type;
  return typeof ct === 'string' && ct.trim() ? ct.trim() : (msg?.content ? 'unknown' : 'missing');
}

function classifyDropReason(msg) {
  if (!msg?.content) return 'missing_content';
  const ct = getRawContentTypeName(msg);
  if (ct === 'text') return 'empty_text';
  if (ct === 'multimodal_text') return 'empty_multimodal_text';
  if (ct === 'code' || ct === 'execution_output') return 'empty_code';
  return ct;
}

function buildDropLedger(rawMessages = [], options = {}) {
  const byReason = {};
  const byContentType = {};
  const contentTypesSet = new Set();
  const messages = [];
  let totalDropped = 0;
  let droppedUser = 0;
  let droppedAssistant = 0;

  for (const raw of rawMessages) {
    if (!raw) continue;
    const ct = getRawContentTypeName(raw);
    contentTypesSet.add(ct);
    if (!shouldIncludeRawMessage(raw, options)) continue;
    const normalized = normalizeChatGPTMessage(raw, options);
    if (normalized) {
      messages.push(normalized);
    } else {
      const reason = classifyDropReason(raw);
      byReason[reason] = (byReason[reason] || 0) + 1;
      byContentType[ct] = (byContentType[ct] || 0) + 1;
      totalDropped++;
      const role = raw.author?.role ?? raw.role;
      if (role === 'user') droppedUser++;
      else if (role === 'assistant') droppedAssistant++;
    }
  }

  return {
    messages,
    droppedUser,
    droppedAssistant,
    dropLedger: {
      totalDropped,
      byReason,
      byContentType
    },
    contentTypesSeen: Array.from(contentTypesSet).sort()
  };
}

function reconcileRoleCountsWithRendered(rawMessages, renderedMessages, droppedUser = 0, droppedAssistant = 0) {
  const counts = computeRoleCounts(rawMessages);
  const droppedShown = droppedUser + droppedAssistant;
  if (droppedShown > 0) {
    counts.user = Math.max(0, counts.user - droppedUser);
    counts.assistant = Math.max(0, counts.assistant - droppedAssistant);
    counts.empty = droppedShown;
  }
  const shown = renderedMessages.length;
  counts.shownTurns = shown;
  counts.visibleTurns = shown;
  return counts;
}

export function normalizeChatGPTMessage(rawMsg, options = {}) {
  if (!shouldIncludeRawMessage(rawMsg, options)) return null;
  const authorRole = rawMsg.author.role;
  const role = authorRole === 'user'
    ? 'user'
    : authorRole === 'system'
      ? 'system'
      : authorRole === 'tool'
        ? 'tool'
        : 'assistant';
  const content = extractChatGPTMessageBlocks(rawMsg);
  if (content.length === 0) return null;

  const timestamp = normalizeTimestamp(rawMsg.create_time);
  return {
    id: rawMsg.id,
    role,
    content,
    ...(timestamp !== undefined ? { timestamp } : {})
  };
}

/**
 * Parses legacy { mapping, current_node } response into ordered raw nodes and normalized messages.
 */
export function parseLegacyMappingPayload(data, options = {}) {
  const mapping = data?.mapping || {};
  const currentNode = data?.current_node || null;

  const rawChain = [];
  const visited = new Set();
  let curr = currentNode;
  while (curr && mapping[curr] && !visited.has(curr)) {
    visited.add(curr);
    const node = mapping[curr];
    rawChain.push(node);
    curr = node.parent;
  }
  rawChain.reverse();

  let branchCount = 0;
  for (const node of Object.values(mapping)) {
    if (Array.isArray(node?.children) && node.children.length > 1) {
      branchCount += node.children.length - 1;
    }
  }

  const knownRootNodeIds = [];
  for (const [nodeId, node] of Object.entries(mapping)) {
    if (!node || typeof node !== 'object') continue;
    const isRootParent = node.parent === null
      || node.parent === 'root'
      || (typeof node.parent === 'string' && node.parent.startsWith('client-created-root'));
    if (isRootParent && (!node.message || nodeId === 'client-created-root' || nodeId.startsWith('client-created-root') || nodeId === 'root' || nodeId.includes('root'))) {
      knownRootNodeIds.push(nodeId);
    } else if (!node.message && node.parent === null) {
      knownRootNodeIds.push(nodeId);
    }
  }
  const knownRootSet = new Set(knownRootNodeIds);

  const rawMessages = rawChain
    .filter(node => node.message)
    .map(node => ({
      id: node.message.id || node.id,
      parent: node.parent && mapping[node.parent]?.message ? (mapping[node.parent].message.id || node.parent) : null,
      parentIsRoot: Boolean(
        node.parent === null
        || (typeof node.parent === 'string' && (node.parent === 'root' || node.parent.startsWith('client-created-root') || knownRootSet.has(node.parent)))
        || (node.parent && mapping[node.parent] && !mapping[node.parent].message)
      ),
      create_time: node.message.create_time,
      raw: node.message
    }));

  const rawMsgObjects = rawMessages.map(entry => entry.raw);
  const { messages, dropLedger, contentTypesSeen, droppedUser, droppedAssistant } = buildDropLedger(rawMsgObjects, options);
  const roleCounts = reconcileRoleCountsWithRendered(rawMsgObjects, messages, droppedUser, droppedAssistant);

  return {
    messages,
    rawMessages: rawMsgObjects,
    dropLedger,
    contentTypesSeen,
    rawChain: rawMessages.map(m => ({
      id: m.id,
      parent: m.parent,
      parentIsRoot: m.parentIsRoot,
      create_time: m.create_time,
      role: m.raw?.author?.role,
      ...(m.raw?.metadata?.is_visually_hidden_from_conversation
        ? { metadata: { is_visually_hidden_from_conversation: true } }
        : {})
    })),
    knownRootNodeIds,
    currentNode,
    tailMessageId: rawMessages.at(-1)?.id || null,
    branch: 'active',
    branchCount,
    alternateVersionsCount: branchCount,
    roleCounts,
    title: data?.title || 'ChatGPT Conversation'
  };
}

const PARENT_FIELD_NAMES = [
  'parent',
  'parent_id',
  'parentId',
  'previous_node',
  'prev_node_id',
  'parent_message_id',
  'parent_message_uuid'
];

export function extractParentField(msg) {
  if (!msg || typeof msg !== 'object') return undefined;
  for (const key of PARENT_FIELD_NAMES) {
    if (msg[key] !== undefined) return msg[key];
  }
  return undefined;
}

/**
 * Parses flat { messages[], page_info, current_node } payload (or single page).
 */
export function parseFlatMessagesPayload(rawMessages = [], meta = {}) {
  const seen = new Set();
  const dedupedRaw = [];
  let branchCount = 0;

  for (const msg of rawMessages) {
    if (!msg || !msg.id) continue;
    if (seen.has(msg.id)) continue;
    seen.add(msg.id);
    dedupedRaw.push(msg);

    const versionCount = msg.metadata?.version_count;
    if (typeof versionCount === 'number' && versionCount > 1) {
      branchCount += versionCount - 1;
    } else if (msg.has_versions === true) {
      branchCount = Math.max(branchCount, 1);
    }
  }

  if (meta.hasVersions && branchCount === 0) {
    branchCount = 1;
  }

  const { messages, dropLedger, contentTypesSeen, droppedUser, droppedAssistant } = buildDropLedger(dedupedRaw, {
    includeToolAndSystem: meta.includeToolAndSystem
  });
  const roleCounts = reconcileRoleCountsWithRendered(dedupedRaw, messages, droppedUser, droppedAssistant);

  return {
    messages,
    rawMessages: dedupedRaw,
    dropLedger,
    contentTypesSeen,
    rawChain: dedupedRaw.map(m => {
      const parentVal = extractParentField(m);
      return {
        id: m.id,
        ...(parentVal !== undefined ? { parent: parentVal } : {}),
        create_time: m.create_time,
        role: m.author?.role,
        ...(m.metadata?.is_visually_hidden_from_conversation
          ? { metadata: { is_visually_hidden_from_conversation: true } }
          : {})
      };
    }),
    currentNode: meta.currentNode ?? null,
    branch: 'active',
    branchCount,
    alternateVersionsCount: branchCount,
    roleCounts,
    title: meta.title || 'ChatGPT Conversation'
  };
}
