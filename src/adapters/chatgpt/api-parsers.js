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
  if (!content) return [];

  const blocks = [];
  const contentType = content.content_type || 'text';

  if (Array.isArray(content.parts)) {
    for (const part of content.parts) {
      if (typeof part === 'string') {
        blocks.push(...splitMarkdownBlocks(part));
      } else if (part && typeof part === 'object') {
        if (part.content_type === 'image_asset_pointer' || part.asset_pointer) {
          const alt = part.metadata?.dalle?.prompt || part.alt || 'image';
          const url = part.asset_pointer || part.url || '';
          const id = part.id || part.asset_pointer || undefined;
          blocks.push({ type: 'image', url, alt, ...(id ? { id } : {}) });
        } else if (part.content_type === 'file') {
          const name = part.name || part.filename || 'file';
          const id = part.id || part.file_id || undefined;
          blocks.push({ type: 'file', name, ...(id ? { id } : {}) });
        } else if (typeof part.text === 'string' && part.text.trim()) {
          blocks.push(...splitMarkdownBlocks(part.text));
        }
      }
    }
  }

  // Handle attachments on metadata if present and not already represented
  if (Array.isArray(msg.metadata?.attachments)) {
    for (const att of msg.metadata.attachments) {
      const name = att?.name || att?.filename;
      if (!name) continue;
      const id = att?.id || att?.file_id || undefined;
      const alreadyHasFile = blocks.some(b => b.type === 'file' && (b.name === name || (id && b.id === id)));
      if (!alreadyHasFile) {
        blocks.push({ type: 'file', name, ...(id ? { id } : {}) });
      }
    }
  }

  if (typeof content.text === 'string' && content.text.trim()) {
    if (contentType === 'code') {
      blocks.push({
        type: 'code',
        language: content.language || 'python',
        code: content.text.trim()
      });
    } else if (contentType === 'execution_output') {
      blocks.push({
        type: 'text',
        text: `[Execution Output]\n${content.text.trim()}`
      });
    } else {
      blocks.push(...splitMarkdownBlocks(content.text));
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
    }
  }

  return {
    messages,
    dropLedger: {
      totalDropped,
      byReason,
      byContentType
    },
    contentTypesSeen: Array.from(contentTypesSet).sort()
  };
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
  const roleCounts = computeRoleCounts(rawMsgObjects);

  const { messages, dropLedger, contentTypesSeen } = buildDropLedger(rawMsgObjects, options);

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

  const roleCounts = computeRoleCounts(dedupedRaw);
  const { messages, dropLedger, contentTypesSeen } = buildDropLedger(dedupedRaw, {
    includeToolAndSystem: meta.includeToolAndSystem
  });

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
