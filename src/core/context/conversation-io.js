import {
  buildConversationHeader,
  renderSingleMessageMarkdown
} from './markdown-renderer.js';
import { formatShortDate } from '../../shared/date-utils.js';
import { parseLegacyMappingPayload } from '../../adapters/chatgpt/api-parsers.js';

function buildSingleFileToc(messages = []) {
  if (messages.length === 0) return '';
  const userTurns = [];
  for (let i = 0; i < messages.length && userTurns.length < 30; i++) {
    const m = messages[i];
    if (m?.role !== 'user') continue;
    const textBlock = (m.content || []).find(b => b?.type === 'text' && b.text?.trim());
    const preview = textBlock ? textBlock.text.replace(/\s+/g, ' ').trim().slice(0, 72) : '(attachment)';
    userTurns.push(`- Turn ${i + 1}: ${preview}`);
  }
  return userTurns.length > 0 ? ['## Table of Contents', ...userTurns].join('\n') : '';
}

const SENSITIVE_FIELD_NAMES = new Set(['token', 'accessToken', 'cookie', 'cookies', 'authorization', 'password', 'secret']);

function stripSensitiveDeep(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) return obj.map(stripSensitiveDeep);
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (SENSITIVE_FIELD_NAMES.has(k)) continue;
    out[k] = stripSensitiveDeep(v);
  }
  return out;
}

/**
 * Exports a conversation as a single well-formed .md string with YAML front matter,
 * table of contents, and safely fenced messages.
 */
export function exportConversationToSingleMarkdown(conversation, options = {}) {
  const messages = Array.isArray(conversation?.messages) ? conversation.messages : [];
  const header = buildConversationHeader(conversation, options);
  const toc = buildSingleFileToc(messages);
  const body = messages.map((m, idx) => renderSingleMessageMarkdown(m, idx)).join('\n\n---\n\n');
  return [header, toc, body].filter(Boolean).join('\n\n');
}

/**
 * Exports normalized conversation JSON with sensitive fields guaranteed stripped.
 */
export function exportConversationToJson(conversation) {
  return JSON.stringify(stripSensitiveDeep(conversation), null, 2);
}

function parseMarkdownBodyToBlocks(text) {
  const blocks = [];
  const lines = String(text || '').split(/\r?\n/);
  let i = 0;
  let textBuf = [];

  const flushText = () => {
    const joined = textBuf.join('\n').trim();
    textBuf = [];
    if (joined) blocks.push({ type: 'text', text: joined });
  };

  while (i < lines.length) {
    const line = lines[i];
    const fenceMatch = line.match(/^(`{3,})(.*)$/);
    if (fenceMatch) {
      flushText();
      const fence = fenceMatch[1];
      const language = (fenceMatch[2] || '').trim();
      const codeLines = [];
      i++;
      while (i < lines.length && !new RegExp(`^${fence}\\s*$`).test(lines[i])) {
        codeLines.push(lines[i]);
        i++;
      }
      blocks.push({ type: 'code', language, code: codeLines.join('\n') });
      i++; // skip closing fence
      continue;
    }
    textBuf.push(line);
    i++;
  }
  flushText();
  return blocks;
}

/**
 * Parses a PHERO-exported Markdown file back into a normalized conversation object.
 */
export function parseImportedMarkdown(markdownText, fallbackTitle = 'Imported Conversation') {
  const raw = String(markdownText || '');
  let title = fallbackTitle;
  let sourceProvider = 'chatgpt';

  const fmMatch = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
  let body = fmMatch ? raw.slice(fmMatch[0].length) : raw;
  if (fmMatch) {
    const srcLine = fmMatch[1].match(/^source:\s*(.+)$/m);
    if (srcLine) {
      const s = srcLine[1].trim().toLowerCase();
      if (s.includes('claude')) sourceProvider = 'claude';
      else if (s.includes('gemini')) sourceProvider = 'gemini';
      else sourceProvider = 'chatgpt';
    }
  }

  const titleMatch = body.match(/^#\s+(.+)$/m);
  if (titleMatch) {
    title = titleMatch[1].trim();
  }

  // Split by `## N. Role` headings
  const headingRegex = /^##\s+\d+\.\s+(User|Assistant|System|Tool)\s*$/gm;
  const matches = [];
  let m;
  while ((m = headingRegex.exec(body)) !== null) {
    matches.push({ index: m.index, end: headingRegex.lastIndex, role: m[1].toLowerCase() });
  }

  const messages = [];
  for (let i = 0; i < matches.length; i++) {
    const start = matches[i].end;
    const end = i + 1 < matches.length ? matches[i + 1].index : body.length;
    let slice = body.slice(start, end).trim();
    // Strip trailing horizontal rule separator between messages
    slice = slice.replace(/\n---\s*$/, '').trim();
    const content = parseMarkdownBodyToBlocks(slice);
    messages.push({
      id: `imp-md-${i + 1}`,
      role: matches[i].role,
      content: content.length > 0 ? content : [{ type: 'text', text: '' }]
    });
  }

  return {
    id: `imported-${Date.now()}`,
    title,
    sourceProvider,
    createdAt: Date.now(),
    messages,
    metadata: { importedFrom: 'markdown' }
  };
}

function normalizeClaudeExportConversation(item) {
  const msgs = Array.isArray(item?.chat_messages) ? item.chat_messages : [];
  const messages = msgs.map((m, i) => ({
    id: m.uuid || `claude-imp-${i}`,
    role: m.sender === 'human' || m.sender === 'user' ? 'user' : 'assistant',
    timestamp: m.created_at ? Date.parse(m.created_at) : undefined,
    content: [{ type: 'text', text: String(m.text || '') }].filter(b => b.text.trim())
  })).filter(m => m.content.length > 0);
  return {
    id: item.uuid || `claude-exp-${Date.now()}`,
    title: item.name || 'Imported Claude Chat',
    sourceProvider: 'claude',
    createdAt: item.created_at ? Date.parse(item.created_at) : Date.now(),
    messages,
    metadata: { importedFrom: 'claude_export' }
  };
}

/**
 * Parses JSON imports:
 * (a) PHERO normalized conversation JSON
 * (b) Official ChatGPT export (array or single mapping object)
 * (c) Claude data export (chat_messages array)
 * Returns an array of searchable conversation entries.
 */
export function parseImportedJson(rawJson, options = {}) {
  const data = typeof rawJson === 'string' ? JSON.parse(rawJson) : rawJson;
  const list = Array.isArray(data) ? data : [data];
  const entries = [];

  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    let conv = null;

    if (Array.isArray(item.messages) && item.sourceProvider) {
      // PHERO normalized JSON
      conv = stripSensitiveDeep(item);
    } else if (item.mapping && item.current_node) {
      // Official ChatGPT export
      const parsed = parseLegacyMappingPayload(item, { includeToolAndSystem: Boolean(options.includeToolAndSystem) });
      conv = {
        id: item.id || item.conversation_id || `cgpt-exp-${entries.length}`,
        title: parsed.title,
        sourceProvider: 'chatgpt',
        createdAt: item.create_time ? Math.round(item.create_time * 1000) : Date.now(),
        messages: parsed.messages,
        metadata: {
          importedFrom: 'chatgpt_export',
          alternateVersionsCount: parsed.alternateVersionsCount
        }
      };
    } else if (Array.isArray(item.chat_messages)) {
      // Claude export format
      conv = normalizeClaudeExportConversation(item);
    }

    if (conv && conv.messages.length > 0) {
      entries.push({
        id: conv.id,
        title: conv.title || 'Untitled Conversation',
        date: formatShortDate(conv.createdAt) || '',
        messageCount: conv.messages.length,
        sourceProvider: conv.sourceProvider,
        conversation: conv
      });
    }
  }

  return entries;
}

/**
 * Extracts and parses `conversations*.json` from a ZIP ArrayBuffer in the browser
 * using native DecompressionStream('deflate-raw'). Zero external dependencies.
 */
export async function parseImportedZipBuffer(arrayBuffer, options = {}) {
  const bytes = new Uint8Array(arrayBuffer);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocdOffset = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('Invalid ZIP file (End of Central Directory missing).');
  }
  const cdCount = view.getUint16(eocdOffset + 10, true);
  let cdOffset = view.getUint32(eocdOffset + 16, true);
  const decoder = new TextDecoder('utf-8');
  const results = [];

  for (let i = 0; i < cdCount; i++) {
    if (view.getUint32(cdOffset, true) !== 0x02014b50) break;
    const method = view.getUint16(cdOffset + 10, true);
    const compSize = view.getUint32(cdOffset + 20, true);
    const nameLen = view.getUint16(cdOffset + 28, true);
    const extraLen = view.getUint16(cdOffset + 30, true);
    const commentLen = view.getUint16(cdOffset + 32, true);
    const localOffset = view.getUint32(cdOffset + 42, true);
    const fileName = decoder.decode(bytes.subarray(cdOffset + 46, cdOffset + 46 + nameLen));
    cdOffset += 46 + nameLen + extraLen + commentLen;

    const base = fileName.split('/').pop() || '';
    if (!/^conversations(-\d+)?\.json$/i.test(base)) continue;

    if (view.getUint32(localOffset, true) !== 0x04034b50) continue;
    const lNameLen = view.getUint16(localOffset + 26, true);
    const lExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + lNameLen + lExtraLen;
    const compressed = bytes.subarray(dataStart, dataStart + compSize);

    let jsonText = '';
    if (method === 0) {
      jsonText = decoder.decode(compressed);
    } else if (method === 8 && typeof globalThis.DecompressionStream !== 'undefined' && typeof globalThis.Response !== 'undefined') {
      const ds = new globalThis.DecompressionStream('deflate-raw');
      const stream = new globalThis.Response(new Blob([compressed]).stream().pipeThrough(ds));
      jsonText = await stream.text();
    } else {
      throw new Error(`Cannot decompress ${fileName} (method ${method}). Extract conversations.json and import it directly.`);
    }
    results.push(...parseImportedJson(jsonText, options));
    // Yield to UI thread between shards so large exports don't freeze popup
    await new Promise(r => setTimeout(r, 0));
  }

  return results;
}
